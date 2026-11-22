"""books: one author per book (books.author_id); drop book_authors and books.author text

Books that had several authors keep only the first one (lowest `position`).

Revision ID: 0013
Revises: 0012
"""
import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "books",
        sa.Column(
            "author_id",
            sa.Integer,
            sa.ForeignKey("authors.id", ondelete="RESTRICT", name="fk_books_author_id"),
        ),
    )
    op.create_index("ix_books_author_id", "books", ["author_id"])
    op.execute(
        """
        UPDATE books b
        SET author_id = first.author_id
        FROM (
            SELECT DISTINCT ON (book_id) book_id, author_id
            FROM book_authors
            ORDER BY book_id, position, author_id
        ) AS first
        WHERE first.book_id = b.id
        """
    )
    op.execute("DROP INDEX IF EXISTS ix_books_author_trgm")
    op.drop_column("books", "author")
    op.drop_table("book_authors")


def downgrade() -> None:
    op.create_table(
        "book_authors",
        sa.Column("book_id", sa.Integer, sa.ForeignKey("books.id", ondelete="CASCADE"),
                  primary_key=True),
        sa.Column("author_id", sa.Integer, sa.ForeignKey("authors.id", ondelete="RESTRICT"),
                  primary_key=True),
        sa.Column("position", sa.SmallInteger, nullable=False, server_default="0"),
    )
    op.create_index("ix_book_authors_author_id", "book_authors", ["author_id"])
    op.execute(
        "INSERT INTO book_authors (book_id, author_id, position) "
        "SELECT id, author_id, 0 FROM books WHERE author_id IS NOT NULL"
    )
    op.add_column("books", sa.Column("author", sa.String(255)))
    op.execute(
        "UPDATE books b SET author = left(a.name, 255) FROM authors a WHERE a.id = b.author_id"
    )
    op.execute(
        "CREATE INDEX ix_books_author_trgm ON books "
        "USING gin (immutable_unaccent(coalesce(author, '')) gin_trgm_ops)"
    )
    op.drop_index("ix_books_author_id", table_name="books")
    op.drop_column("books", "author_id")
