"""Read-only, paginated worker field suggestions within the current organisation."""
import re


def contractor_suggestions(service, principal, search, page=1, page_size=20):
    return worker_field_suggestions(service, principal, 'contractor_name', search, page, page_size)


def designation_suggestions(service, principal, search, page=1, page_size=20):
    return worker_field_suggestions(service, principal, 'designation', search, page, page_size)


def worker_field_suggestions(service, principal, field, search, page=1, page_size=20):
    if field not in {'contractor_name', 'designation'}:
        raise ValueError('Unsupported worker suggestion field')
    rows = list(service.db.workers.aggregate([
        {'$match': service.workers.query(principal)},
        {'$project': {'name': {'$trim': {'input': {'$convert': {'input': '$' + field, 'to': 'string', 'onError': '', 'onNull': ''}}}}}},
        {'$match': {'name': {'$ne': '', '$regex': re.escape(search.strip()), '$options': 'i'}}},
        {'$group': {'_id': {'$toLower': '$name'}, 'name': {'$first': '$name'}}},
        {'$sort': {'name': 1, '_id': 1}},
        {'$facet': {
            'items': [{'$skip': (page - 1) * page_size}, {'$limit': page_size}],
            'count': [{'$count': 'total'}],
        }},
    ], collation={'locale': 'en', 'strength': 2}))
    result = rows[0] if rows else {'items': [], 'count': []}
    total = result['count'][0]['total'] if result['count'] else 0
    return {'items': [row['name'] for row in result['items']], 'total': total,
            'page': page, 'page_size': page_size, 'has_more': page * page_size < total}
