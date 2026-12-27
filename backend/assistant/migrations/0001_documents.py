"""
The table Rig searches (rag.py) and `ingest_docs` fills. Postgres with pgvector
only. Elsewhere it is skipped, because trip planning must work without Rig.
"""

from django.db import migrations

STATEMENTS = [
    "CREATE EXTENSION IF NOT EXISTS vector",
    """
    CREATE TABLE documents (
        id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        content   text  NOT NULL,
        metadata  jsonb NOT NULL DEFAULT '{}'::jsonb,
        embedding vector(768)
    )
    """,
    "CREATE INDEX documents_embedding_hnsw ON documents USING hnsw (embedding vector_cosine_ops)",
    "CREATE INDEX documents_content_fts ON documents USING gin (to_tsvector('english', content))",
    # Supabase can expose public tables over its web API. Django connects as the
    # table's owner, which row level security doesn't restrict.
    "ALTER TABLE documents ENABLE ROW LEVEL SECURITY",
]


def create_documents(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    with schema_editor.connection.cursor() as cur:
        cur.execute("SELECT to_regclass('documents')")
        if cur.fetchone()[0]:
            return  # set up by hand from the old SUPABASE_SETUP.md
        cur.execute("SELECT 1 FROM pg_available_extensions WHERE name = 'vector'")
        if not cur.fetchone():
            print("\n  pgvector isn't available; Rig's document search will be off.")
            return
        for statement in STATEMENTS:
            cur.execute(statement)


class Migration(migrations.Migration):
    initial = True
    dependencies = []
    # Leaves the table behind on reverse: it may predate this migration.
    operations = [migrations.RunPython(create_documents, migrations.RunPython.noop)]
