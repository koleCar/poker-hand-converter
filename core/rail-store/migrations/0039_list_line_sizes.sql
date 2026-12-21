-- rail-store schema, version 39 (2026-12-21, the owner's ask): all-ins and
-- overbets in the filter builder's flop, turn and river lines - the hero
-- went all-in, faced an all-in, overbet, faced an overbet.
--
-- `line_sizes` holds them as bits (`facts::LINE_SIZES`, `facts::
-- line_size_bit`): on street s (0 flop, 1 turn, 2 river) bit s * 4 + k for
-- allIn, facingAllIn, overbet, facingOverbet. An overbet is a bet over the
-- pot before it, or a raise whose increment is over the pot after calling.
--
-- The column comes from the PHF, which SQL cannot read: the migration's Rust
-- step (`facts::add_line_sizes`) adds it to `hand_list`, `recompute_list`
-- and `subject_list` when missing and fills `hand_list` in its transaction,
-- so no statistics rebuild is needed. New hands get it where the list row
-- is written (`facts::derive`).
--
-- `subject_list` is derived and disposable: its rows are dropped here, so a
-- player opened next is written again with the column filled.

DELETE FROM subject_list;
DELETE FROM subject_built;
