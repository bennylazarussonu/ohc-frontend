"""Read-only suggestions from a supplier's own latest matching previous offers."""
from bson.decimal128 import Decimal128


def text(value):
    return ' '.join(str(value or '').split()).casefold()


def identity(item):
    return (item.get('kind', 'medicine'), str(item.get('medicine_id') or item.get('supply_id') or ''),
            text(item.get('name')), text(item.get('unit')))


def previous_offers(db, indent, supplier_id, session=None):
    wanted = {item['id']: item for item in indent['items']}
    ids = [str(item.get('medicine_id') or item.get('supply_id')) for item in wanted.values()]
    pipeline = [
        {'$match': {'buyer_id': indent['buyer_id'], 'suppliers.id': str(supplier_id),
                    '_id': {'$ne': indent['_id']}, 'status': {'$in': ['sent', 'ordered']}}},
        {'$lookup': {'from': 'pharmacy_quotes', 'let': {'source': '$_id'}, 'pipeline': [
            {'$match': {'supplier_id': supplier_id, 'buyer_id': indent['buyer_id'],
                        '$expr': {'$eq': ['$indent_id', '$$source']}}}], 'as': 'quote'}},
        {'$unwind': '$quote'},
        {'$lookup': {'from': 'pharmacy_indent_revisions', 'let': {'source': '$_id',
                     'revision': {'$ifNull': ['$quote.request_revision', 1]}}, 'pipeline': [
            {'$match': {'buyer_id': indent['buyer_id'], 'suppliers.id': str(supplier_id),
                        '$expr': {'$and': [{'$eq': ['$indent_id', '$$source']}, {'$eq': ['$request_revision', '$$revision']}]}}},
            {'$project': {'items': 1}}], 'as': 'request'}},
        {'$unwind': '$request'},
        {'$match': {'$or': [{'request.items.medicine_id': {'$in': ids}}, {'request.items.supply_id': {'$in': ids}}]}},
        {'$sort': {'quote.updated_at': -1, 'quote._id': -1}},
        {'$project': {'code': 1, 'quote': 1, 'request.items': 1}},
    ]
    found = {}
    for source in db.pharmacy_indents.aggregate(pipeline, session=session):
        items = {item['id']: item for item in source['request']['items']}
        quote = source['quote']
        for key, item in wanted.items():
            if key in found:
                continue
            matches = [line for line in quote['lines'] if line['item_id'] in items
                       and identity(items[line['item_id']]) == identity(item)
                       and not line.get('not_applicable') and line.get('quantity', 0) > 0
                       and (not item.get('brand') or text(item['brand']) == text(line.get('brand')))
                       and all(line.get(field) is not None for field in ['unit_price', 'discount_percent', 'tax_percent'])]
            # Different offered brands/packages for one identity require an explicit choice.
            if len(matches) != 1:
                continue
            offered = {field: (str(value.to_decimal()) if isinstance(value, Decimal128) else value)
                       for field, value in matches[0].items()}
            found[key] = {'item_id': key, 'line': offered, 'source': {'indent_code': source['code'],
                          'quoted_at': quote['updated_at'].isoformat(), 'quote_version': quote['version']}}
        if len(found) == len(wanted):
            break
    return [found[item['id']] for item in indent['items'] if item['id'] in found]
