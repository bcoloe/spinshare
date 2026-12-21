"""add is_priority_pick to group_albums

Revision ID: 7916b243ce93
Revises: 4ceb879134b7
Create Date: 2026-12-21 08:18:27.518428

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '7916b243ce93'
down_revision: Union[str, Sequence[str], None] = '4ceb879134b7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # Existing rows default to false: earlier priority draws left no record, so
    # they cannot be backfilled.
    op.add_column('group_albums', sa.Column('is_priority_pick', sa.Boolean(), server_default='false', nullable=False))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('group_albums', 'is_priority_pick')
