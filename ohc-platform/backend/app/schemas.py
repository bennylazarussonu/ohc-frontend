import re
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

Role = Literal["ADMIN", "DOCTOR", "EMPLOYEE"]
Module = Literal["ohc", "laboratory", "pharmacy", "industry"]
OrganisationStatusFilter = Literal["all", "active", "suspended"]
OrganisationModuleFilter = Literal["all", "none", "ohc", "laboratory", "pharmacy", "industry"]
NotificationCategory = Literal["general", "operations", "safety", "policy"]
NotificationPriority = Literal["normal", "important", "urgent"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)


class Login(Input):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class PasswordChange(Input):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)


class PasswordReset(Input):
    password: str = Field(min_length=12, max_length=256)


class UserCreate(Input):
    username: str
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=12, max_length=256)
    role: Role = "EMPLOYEE"
    procurement_enabled: bool = False
    procurement_approver: bool = False

    @field_validator("username")
    @classmethod
    def username_format(cls, value):
        value = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,63}", value):
            raise ValueError("Use 3–64 lowercase letters, numbers, dots, hyphens or underscores")
        return value

    @field_validator("name")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Name cannot be blank")
        return value.strip()


class StaffCreate(Input):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=12, max_length=256)
    procurement_enabled: bool = False
    procurement_approver: bool = False

    @field_validator("username")
    @classmethod
    def username_format(cls, value):
        return UserCreate.username_format(value)


class PlatformUserCreate(UserCreate):
    role: Literal["ADMIN", "EMPLOYEE"] = "EMPLOYEE"


class UserUpdate(Input):
    role: Role | None = None
    active: bool | None = None
    procurement_enabled: bool | None = None
    procurement_approver: bool | None = None
    access_profile: str | None = Field(default=None, max_length=50)
    access_overrides: dict[str, StrictBool] | None = Field(default=None, max_length=100)
    access_version: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def complete_access(self):
        if self.access_profile is not None or self.access_overrides is not None or self.access_version is not None:
            if self.access_profile is None or self.access_overrides is None or self.access_version is None:
                raise ValueError("Reload this person's access and provide the profile, permission choices and current version together.")
        return self


class DoctorCreate(Input):
    name: str = Field(min_length=1, max_length=120)
    qualification: str = Field(default="", max_length=200)
    designation: str = Field(default="", max_length=200)
    regn_no: str = Field(min_length=1, max_length=100)

    @field_validator("name", "regn_no")
    @classmethod
    def nonblank(cls, value):
        return UserCreate.nonblank(value)

    @field_validator("qualification", "designation")
    @classmethod
    def trim(cls, value):
        return value.strip()


class DoctorSelfSave(DoctorCreate):
    version: int = Field(default=0, ge=0)
    qualification: str = Field(min_length=1, max_length=200)

    @field_validator("qualification")
    @classmethod
    def require_qualification(cls, value):
        if not value.strip():
            raise ValueError("Enter your clinical qualification")
        return value.strip()


class PublicDoctor(BaseModel):
    id: str
    number: int
    user_id: str
    version: int = 1
    name: str
    qualification: str
    designation: str
    regn_no: str
    available: bool
    created_at: str
    updated_at: str


class DoctorCredentials(BaseModel):
    username: str
    password: str


class DoctorCreated(BaseModel):
    doctor: PublicDoctor
    credentials: DoctorCredentials


class OrganisationCreate(Input):
    name: str = Field(min_length=1, max_length=120)
    modules: list[Module] = Field(default_factory=list, max_length=4)
    pharmacy_mode: Literal["internal", "commercial"] | None = None
    admin_name: str = Field(min_length=1, max_length=120)
    admin_username: str
    admin_password: str = Field(min_length=12, max_length=256)

    @field_validator("name", "admin_name")
    @classmethod
    def nonblank(cls, value):
        return UserCreate.nonblank(value)

    @field_validator("admin_username")
    @classmethod
    def username_format(cls, value):
        return UserCreate.username_format(value)

    @field_validator("modules")
    @classmethod
    def unique_modules(cls, value):
        return list(dict.fromkeys(value))


class OrganisationUpdate(Input):
    active: bool | None = None
    modules: list[Module] | None = Field(default=None, max_length=4)
    pharmacy_mode: Literal["internal", "commercial"] | None = None


class NotificationCreate(Input):
    title: str = Field(min_length=1, max_length=160)
    message: str = Field(default="", max_length=5000)
    expires_at: AwareDatetime | None = None
    category: NotificationCategory = "general"
    priority: NotificationPriority = "normal"

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        return UserCreate.nonblank(value)


class NotificationUpdate(Input):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    message: str | None = Field(default=None, max_length=5000)
    expires_at: AwareDatetime | None = None
    status: Literal["inactive"] | None = None
    category: NotificationCategory | None = None
    priority: NotificationPriority | None = None

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if value is None:
            raise ValueError("Title cannot be empty")
        return UserCreate.nonblank(value)


class PublicUser(BaseModel):
    id: str
    username: str
    name: str
    active: bool
    must_change_password: bool
    created_at: str
    role: str | None = None
    procurement_enabled: bool = False
    procurement_approver: bool = False
    access_profile: str | None = None
    access_version: int = 1
    access_configured: bool = False


class Organisation(BaseModel):
    branding_version: int = Field(default=0, ge=0)
    pharmacy_mode: Literal["internal", "commercial"] | None = None
    id: str
    name: str
    slug: str
    active: bool
    modules: list[str]
    created_at: str


class PlatformOrganisation(Organisation):
    organisation_login_url: str


class OrganisationDirectoryItem(Organisation):
    user_count: int = Field(ge=0)
    active_user_count: int = Field(ge=0)


class OrganisationDirectoryPage(BaseModel):
    items: list[OrganisationDirectoryItem]
    total: int
    page: int
    page_size: int


class NotificationPublisher(BaseModel):
    id: str | None = None
    name: str | None = None


class PublicNotification(BaseModel):
    id: str
    title: str
    message: str
    status: Literal["active", "inactive", "expired"]
    category: NotificationCategory
    priority: NotificationPriority
    publisher: NotificationPublisher
    published_at: str
    expires_at: str
    created_at: str | None = None
    updated_at: str | None = None
    unpublished_at: str | None = None


class NotificationPage(BaseModel):
    items: list[PublicNotification]
    total: int
