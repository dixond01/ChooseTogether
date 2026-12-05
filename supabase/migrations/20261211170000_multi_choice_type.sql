-- Multiple-choice custom fields: participants can tick several options
-- (see Documents/spec/submission-form.md). The enum value is added on its own
-- because Postgres can't use a new enum value in the transaction that adds it;
-- the next migration uses it.
alter type field_type add value 'multi_choice' after 'choice';
