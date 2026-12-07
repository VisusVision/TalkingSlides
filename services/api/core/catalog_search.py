"""Case-insensitive catalog title substring matching on SQLite and PostgreSQL."""

from django.db.models import F, Value
from django.db.models.functions import Lower, Replace
from django.db.models.lookups import Contains


_TURKISH_UPPER = "ÖÇİIŞĞÜ"


def _title_match(query, lowercase_letters):
    title = F("title")
    for upper, lower in zip(_TURKISH_UPPER, lowercase_letters):
        title = Replace(title, Value(upper), Value(lower))
    folded_query = query.translate(str.maketrans(_TURKISH_UPPER, lowercase_letters)).lower()
    return Contains(Lower(title), folded_query)


def filter_catalog_title(projects, query):
    # Match English I/i and Turkish I/ı without conflating lowercase i and ı.
    return projects.filter(_title_match(query, "öçiişğü") | _title_match(query, "öçiışğü"))
