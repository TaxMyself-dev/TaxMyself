# Owner authorization for email document search

Apply [the schema change](email-document-search-authorization.sql) before deploying
the matching backend. Existing and new owners start with authorization disabled.
Historical scans and connected mailboxes do not grant authorization. Deploy all
backends and workers sharing the queue together so old versions cannot dispatch
or read the mailbox before authorization.

Gmail and Outlook connections continue through OAuth and remain connected without
scanning for an owner who has not opted in. The authenticated owner chooses Find
Documents in onboarding or in the mailbox settings to enable document search for
the account. The server validates the selected mailbox before recording the
choice and dispatching the first scan. The permission persists if dispatch fails
and the explicit action can be retried. After opt-in, later connections and the
nightly sync use the existing automatic behavior. Unrelated settings and profile
updates do not grant authorization.

An onboarding reset that should simulate a new user must also reset
`user.emailDocumentSearchAuthorized` to false for the target owner.
