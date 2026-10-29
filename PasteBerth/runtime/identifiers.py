"""Shared syntax for public zone and collection identifiers."""

# A leading alphanumeric prevents URL path segments such as "." and "..".
ZONE_ID_COMPONENT_PATTERN = r"[a-z0-9][a-z0-9._-]{0,63}"
ZONE_ID_PATTERN = rf"^{ZONE_ID_COMPONENT_PATTERN}$"
COLLECTION_ID_PATTERN = rf"^@{ZONE_ID_COMPONENT_PATTERN}$"
