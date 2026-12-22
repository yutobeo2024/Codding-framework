# Attack Classes

Not every class applies to every change. Use the ones that fit the operations that the change touches.

**Injection**
Trace untrusted input from entry point to dangerous sink: SQL queries, HTML output, shell commands, template engines, file paths, HTTP redirects, deserialization, log injection.
Do not stop at the obvious direct paths. Look for indirect injection: data stored safely, then retrieved and used in a dangerous context by different code. Look for injection through field names, keys, headers, and metadata, not just values. Look for injection into secondary systems (logs, caches, search indexes, analytics).

**Access control**
Verify that a caller cannot do something outside its authority. Go beyond checking whether permission checks exist: verify they check the right permission for the right resource via the right mechanism:
- Is there a path to the same state change that checks a different (weaker) permission?
- Can a field in the request body override what the permission system intended to restrict?
- Are there endpoints that gate on authentication but forget authorization?
- Does the same resource have multiple access paths with inconsistent checks?
- What about bulk, batch, export, and import operations: do they enforce per-item permissions?

**Resource and file handling**
- Path traversal (reading or writing outside intended directories), including through symlinks, encoded sequences, and null bytes
- SSRF (making the application fetch attacker-controlled URLs), including through redirects, DNS rebinding, and URL parser differentials
- Unsafe deserialization, archive extraction (zip slip), temp file handling
- Race conditions on file operations (TOCTOU between check and use)

**Cryptography and secrets**
- Weak randomness for security-critical values (tokens, keys, nonces)
- Hardcoded secrets, secrets in logs, error messages, URLs, or client-visible responses
- Broken key derivation, missing HMAC verification, nonce reuse
- Timing side-channels on secret comparison
- What happens when crypto operations fail? Does the error path fall back to no-crypto?

**Business logic**
- **State machine violations**: Can you skip steps? Go backwards? Reach an invalid state? What happens if you replay a completed flow? If step 2 of 3 fails, is step 1 rolled back?
- **Race conditions with business impact**: Concurrent operations that produce invalid states (double-spend, double-approve, lost updates). Focus on operations that check-then-act non-atomically.
- **Numeric and quantity manipulation**: Negative values, zero values, overflow, precision loss, type coercion between string and number.
- **Access boundary violations**: Not "does the permission check exist" but "is it the right check for the business rule?" Can input to one operation bypass a restriction enforced on a different operation for the same effect?
- **Implicit trust assumptions**: Data from storage, config, or other components assumed safe because "we validated it on the way in." What if a different code path wrote it?
- **Time-based logic**: Expiry checks, scheduling, rate windows, clock skew. What happens at exact boundary moments? What about timezone differences between components?
- **Plan and entitlement**: Does each paid feature and count limit read the current server-side entitlement at the gate, with one atomic check for a count?
- **Default and fallback behavior**: What is the security posture when config is missing? When a feature flag is off? When a dependency is unavailable? When the system is mid-migration?

**Feature abuse and data leakage**
- **Export or backup as exfiltration**: Can a low-privilege user trigger an export that includes data above their access level? Does it include deleted, draft, or private content?
- **Import or restore as injection**: Can import overwrite existing data, or create records that bypass normal validation? Does it respect the same permission model as the UI?
- **Search, filter, and sort as oracle**: Can search queries reveal whether content exists that the user cannot directly access? Does sorting by a hidden field reveal its values through result ordering?
- **Enumeration through side effects**: Do error messages, status codes, or response sizes differ between "does not exist" and "no access"? Can you enumerate users through password reset, invite, or registration flows?
- **Notification or webhook as SSRF**: Can a user set a URL that the server fetches? Is it validated against internal networks? What about after a redirect?

**Trust boundaries**
- **Cross-component trust gaps**: Component A validates input and passes it to component B. Compare the exact guarantee A produces with what B assumes, including truncation, type coercion, normalization, and tenant scope.
- **Second-order use**: Data safe when stored may become dangerous in a later context. A slug becomes a file path, escaped text enters raw rendering, or a stored string becomes a URL, regex, or template.
- **Timing and ordering**: Review setup, migration, soft-delete, revoke and cache expiry, check and use, and validate and consume windows.
- **Rollback and recovery**: Undelete, restore, revision rollback, and cancellation must apply current ownership, validation, and authorization.
- **Values that a trusted hop sets**: For each header, claim, or source address that the code treats as set by a trusted component, can the client set it first? Network location is not authentication.

**Absent and uneven controls**
This class starts from a control that must be present and is not, or that one path applies and another path does not. No line of such code looks wrong, so a reader can read the whole file and report nothing. Write down the controls that the entry point must have, then find the line that applies each one:
- **Sibling comparison**: List the handlers or methods that do the same kind of work. Compare the checks of each: authentication, authorization, validation, size limit, attempt limit. Does one sibling have fewer checks than the others?
- **Every path to the same effect**: List every way to reach a protected effect: API version, rewrite target, internal call, job. Does each path pass the same authentication, policy, and limits?
- **State that outlives its request**: Module variables, singletons, caches, pooled connections with their session settings. Can the identity or data of one request stay there and reach the next? Identity set for one request must be cleared on every exit, including errors. A handler that runs without a request (timer, scheduled job, queue consumer): where does it get its principal?
- **Limits on work before authentication**: What bounds the failed attempts at a login, token, code, or reset check? What bounds the size of a body, the number of items, and the nesting depth before the caller is known?
- **Names that reach an interpreter**: A sort column, field name, table, operator, direction, or format that the request chooses. Value escaping does not protect a name. Is the name checked against the set of registered names before it goes into a query, path, template, or command?
- **Setup and first-run paths**: Does a first-user or bootstrap endpoint decide "not set up yet" and then act in a separate step? Can two requests both pass the decision? Is it closed after setup?
- **Check and use on the same form**: Is a value compared or validated in one form (raw, encoded, mixed case, not normalized) and used in another?
- **Failure paths**: When a check raises an error, times out, gets an absent or empty value, or loses its backing store, does the code deny? Find each `catch`, default value, and early return on a security decision, and what the caller gets.

An absent control is a finding only with a concrete boundary: name the caller who reaches the path, the control that is absent, the sibling or path that has it when one exists, and the result. Do not report an absent second layer when a control that you can see gives the same guarantee.

**More to check: data and identity**
- **Property-level read policy**: Each property returned by a serializer, projection, include, or field-selection parameter must come from an allowlist chosen by caller role and object state. An object-level check does not authorize every field of that object; returning the whole row is a defect when it holds a protected property.
- **Property-level write allowlist**: Request binders, patch handlers, ORM bulk updates, and import rows: a server-side allowlist of writable properties for each role must apply.
- **Canonical identifiers**: Identifier comparison must use one canonical case and Unicode form at registration, lookup, and cache key.
- **Aggregate bounds on bulk reads**: List, search, and export routes: page size and total reach must be capped on the server.
- **Password verifier storage**: A dedicated password-hashing function with a unique random salt and current cost settings, and no fast-digest fallback.
- **Effective entropy of generated values**: Tokens and codes must come from the system generator and keep enough bits after truncation and encoding for their lifetime and attempt limit.
- **Mode flags as security gates**: Each route, authentication bypass, seed user, or weaker setting that a mode flag turns on (`import.meta.env.DEV`, a `NODE_ENV` check): what sets the flag, and what is its value when unset? A check for not `production` is on when `NODE_ENV` is unset.

**More to check: business rules and abuse of value**
- **Server recomputation of price at commit**: Amounts, quantities, tax, and currency must be recomputed on the server from trusted item identifiers, with checked decimal arithmetic, sign and maximum bounds, and merged duplicate lines.
- **Payment event binding**: Each provider callback must be authenticated, deduplicated, and matched to one transaction by reference, amount, and currency; state must only move forward; cumulative refunds must never exceed the captured amount.
- **Atomic benefit redemption**: For coupons, rewards, and credits, the eligibility check and the consumption must be one atomic write.
- **Approval bound to the executed operation**: The executor must act on what was rendered to the approver, reject later edits, reject the requester as approver, and consume the approval once.
- **Outbound message limits**: Where a lower-trust action sends email, SMS, or notifications, a cumulative limit must apply on every equivalent route.

**More to check: files, interpreters, and outbound requests**
- **Caller-selected file targets**: A request or stored field that names a file must resolve to an object the caller is authorized for.
- **One file-type decision**: Uploads: one decision from decoded content must govern acceptance, storage, and serving, with a fixed type, a no-sniff header, and attachment disposition.
- **Active content in exported files**: Exporters to spreadsheet or delimited formats must force each user-controlled field to literal text, also after leading whitespace.
- **Command strings passed to a shell**: Lower-trust values go in as separate arguments, never into the string; and an argument must not be read as an option.
- **Operator objects and raw fragments in query builders**: Filter, sort, and relation inputs must be a scalar of the expected type or a member of a closed schema. Reject caller-supplied operator keys, nested objects, and raw SQL fragments.
- **Output-context encoding**: Raw helpers such as `dangerouslySetInnerHTML` and `v-html` get only server-owned or sanitized markup. A URL needs a scheme allowlist that blocks `javascript:`.
- **Log record structure**: Lower-trust values must not create a record boundary or overwrite a fixed field; secrets and personal data must not enter the log.
- **Stored delivery destinations**: The worker must apply destination policy to the effective address at each delivery, retry, and redirect, not only at registration; the check must classify the parsed address, not the host text.

**Obvious things**
- Hardcoded passwords, API keys, or tokens; test or seed credentials that work in production
- TODO, FIXME, or HACK comments that reference security
- An unprotected `/debug`, `/admin`, `/test`, `/metrics`, `/env`, or `/config` endpoint
- `eval()`, `Function()`, or `import()` with dynamic input
- CORS with a wildcard or reflected origin combined with credentials
- Session cookies missing `HttpOnly`, `Secure`, or `SameSite`
- Open redirects (`redirect`, `return`, `next`, `url` parameters that feed into redirects without validation)
- Error responses in production returning stack traces, internal paths, or SQL errors

A flag is not a finding: trace the impact before reporting.
