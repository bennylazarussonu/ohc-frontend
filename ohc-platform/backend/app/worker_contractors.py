"""Read-only contractor suggestions from the current organisation's worker register."""
import re


def contractor_suggestions(service, principal, search):
    rows = service.db.workers.aggregate([
        {'$match': service.workers.query(principal)},
        {'$project': {'name': {'$trim': {'input': {'$convert': {'input': '$contractor_name', 'to': 'string', 'onError': '', 'onNull': ''}}}}}},
        {'$match': {'name': {'$ne': '', '$regex': re.escape(search.strip()), '$options': 'i'}}},
        {'$group': {'_id': {'$toLower': '$name'}, 'name': {'$first': '$name'}}},
        {'$sort': {'name': 1}}, {'$limit': 20},
    ], collation={'locale': 'en', 'strength': 2})
    return {'items': [row['name'] for row in rows]}
