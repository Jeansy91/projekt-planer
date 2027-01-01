-- A new address counts only once the link sent to it is confirmed. Until then it
-- waits here, with the link.

alter table login.mail_tokens add column email text;

alter table login.mail_tokens drop constraint mail_tokens_kind_check;
alter table login.mail_tokens add constraint mail_tokens_kind_check check (kind in ('confirm', 'reset', 'change'));
alter table login.mail_tokens add constraint mail_tokens_email_check check ((kind = 'change') = (email is not null));

-- One pending change per account: a new request replaces it
create unique index mail_tokens_change_idx on login.mail_tokens (user_id) where kind = 'change';
