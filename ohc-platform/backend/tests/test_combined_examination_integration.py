"""Combined measurements: transactional save, tenant isolation and no partial writes."""
from copy import deepcopy
from unittest import skipUnless
import os
from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
from app.access_control import required_permission
from app.documents import PreEmploymentDocument, persisted, request_context
from app.preemployment_schemas import ExaminationSave
from test_admin_opd_integration import AdministratorOPDTests

@skipUnless(os.environ.get('ADMIN_OPD_TEST_MONGO'), 'Needs disposable MongoDB')
class CombinedExaminationTests(AdministratorOPDTests):
    def setUp(self):
        super().setUp()
        request_context.get().update(path='/api/v1/organisation/preemployment/{target}/examination',method='POST')
        self.row=persisted(PreEmploymentDocument,organisation_id=self.org,number=1,candidate={'name':'DUMMY WORKER'},date_of_examination='2026-12-13',created_at=self.now,updated_at=self.now)
        self.db.preemployment.insert_one(self.row)
        self.row=self.db.preemployment.find_one({'_id':self.row['_id']})
        self.payload={'version':1,'reviewed':True,'vitals':{'temperature':98.6,'height':170,'weight':70,'pulse':72,'systolic':120,'diastolic':80,'respiratory_rate':16,'spo2':98},'vision':{'far_right_wo':'6/9','far_left_wo':'6/6','near_right_wo':'N6','near_left_wo':'N6','color_perception':'Normal'}}
    def combined(self,actor=None,payload=None):
        return self.svc.preemployment.change(actor or self.admin,str(self.row['_id']),ExaminationSave(**(payload or self.payload)),'examination','dummy-combined')
    def test_both_sections_committed_once_with_computed_values_and_no_outcome(self):
        result=self.combined()
        self.assertEqual((result['vitals_status'],result['vision_status'],result['version']),('Done','Done',2))
        self.assertEqual(result['vitals']['bmi'],24.22)
        self.assertEqual(result['vision']['far_right_wo'],'6/9')
        self.assertEqual(result['status'],'On-Going')
        self.assertIsNone(result['fitness'])
    def test_invalid_either_section_never_changes_the_record(self):
        for section,field,value in [('vision','near_left_wo',''),('vision','far_right_w','6/9'),('vitals','spo2',101),('vitals','diastolic',130)]:
            data=deepcopy(self.payload);data[section][field]=value
            with self.subTest(field=field),self.assertRaises(ValidationError):self.combined(payload=data)
            self.assertEqual(self.db.preemployment.find_one({'_id':self.row['_id']}),self.row)
    def test_conflict_keeps_both_saved_sections_unchanged(self):
        self.combined();before=self.db.preemployment.find_one({'_id':self.row['_id']})
        with self.assertRaises(HTTPException) as error:self.combined()
        self.assertEqual(error.exception.status_code,409)
        self.assertEqual(self.db.preemployment.find_one({'_id':self.row['_id']}),before)
    def test_other_tenant_cannot_save_the_examination(self):
        with self.assertRaises(HTTPException) as error:self.combined(actor=self.other_doctor)
        self.assertEqual(error.exception.status_code,404)
        self.assertEqual(self.db.preemployment.find_one({'_id':self.row['_id']}),self.row)
    def test_review_acknowledgement_is_required(self):
        data=deepcopy(self.payload);data['reviewed']=False
        with self.assertRaises(HTTPException) as error:self.combined(payload=data)
        self.assertEqual(error.exception.status_code,422)
        self.assertEqual(self.db.preemployment.find_one({'_id':self.row['_id']}),self.row)
    def test_completed_and_cancelled_examinations_cannot_be_changed(self):
        for status in ['Cancelled','Declared Fit']:
            self.db.preemployment.update_one({'_id':self.row['_id']},{'$set':{'status':status}})
            before=self.db.preemployment.find_one({'_id':self.row['_id']})
            with self.assertRaises(HTTPException):self.combined()
            self.assertEqual(self.db.preemployment.find_one({'_id':self.row['_id']}),before)
    def test_doctor_can_save_and_restricted_staff_cannot(self):
        with self.assertRaises(HTTPException) as error:self.combined(actor=self.employee)
        self.assertEqual(error.exception.status_code,403)
        self.assertEqual(self.combined(actor=self.doctor)['vision_status'],'Done')
    def test_new_route_requires_the_existing_examination_permission(self):
        self.assertEqual(required_permission('/api/v1/organisation/preemployment/{target}/examination','POST'),'preemployment:examine')
