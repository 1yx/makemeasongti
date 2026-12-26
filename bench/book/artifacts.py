"""Paths for evidence in workspaces on Unicode-normalizing file systems."""
import unicodedata


def file_key(k):
    # Compatibility ideographs may be canonically equivalent to a separate
    # source row. NFD may be used for comparison, never to change the text.
    return k if unicodedata.normalize("NFD", k) == k else f"u{ord(k):x}"
