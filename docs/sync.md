# Terminal sync, format 1

How profiles, settings and, if the user wants, keys are kept the same on several devices through a private Cloudflare R2 bucket. Any app that follows this file can take part. `sync-vectors.json` has test values for every step, and an implementation must pass all of them.

"Must" marks what other devices rely on. The rest is up to each app.

## What it protects

- Everything is encrypted on the device. Cloudflare, and anyone with only the bucket's token, sees sizes, times and random ids
- Whoever has the token can still delete the data or put back an older copy. Devices merge, so an older copy changes nothing on a device that has newer records
- Whoever has the token and the passphrase can read everything. A weak passphrase can be guessed offline by anyone who gets the bucket's contents
- Changing the passphrase doesn't help against someone who already had the old one. Starting over with a new vault and replacing the SSH keys does
- Saved SSH passwords, trusted server fingerprints, open tabs and window sizes are never synced

## Bucket

| Object | What |
| --- | --- |
| `v1/vault.json` | How to get the vault key from the passphrase. Not secret |
| `v1/<vault>/data` | Encrypted: profiles, settings, themes, shortcuts |
| `v1/<vault>/keys` | Encrypted: keys. Only read or written by devices where the user turned on key sync |

`<vault>` is the vault's id: 16 random bytes as 32 lowercase hex digits. Tests replace `v1/` with `test-<random>/` and delete it afterwards. They must never touch `v1/`.

### Signing in

- The address is `https://<account>.r2.cloudflarestorage.com/<bucket>`, also with `.eu.` or `.fedramp.` before `r2`. Any other host must be refused. `<account>` is 32 hex digits
- The user enters the address and a Cloudflare API token. The S3 access key id is the token's id, and the S3 secret is the SHA-256 of the token as lowercase hex
- The token's id is `result.id` from `GET https://api.cloudflare.com/client/v4/accounts/<account>/tokens/verify` with `Authorization: Bearer <token>`. If that refuses the token, try `/client/v4/user/tokens/verify`
- After that only the access key id and secret are kept, never the token. They must be in the system's keyring or keystore, and never in a settings file, log or error
- Requests use path-style addresses and AWS Signature Version 4 with region `auto`, service `s3`, and signed headers `host;x-amz-content-sha256;x-amz-date`. Redirects must not be followed

### Setup code

Brings the address and credentials to another device, as text or a QR code:

`terminal-sync:1:` followed by unpadded base64url of `{"endpoint":"https://<account>.r2.cloudflarestorage.com","bucket":"…","accessKeyId":"…","secretAccessKey":"…"}`

It must never hold the passphrase, and the app must say that the passphrase is still needed. It must only be made when the user asks for it. A reader checks the endpoint as above.

## Encryption

Only these: Argon2id, HKDF-SHA256, AES-256-GCM with a 16-byte tag, and the system's secure random generator. Base64 is the standard alphabet with padding, except in the setup code.

### Passphrase

1. Remove spaces, tabs and line breaks at both ends, apply Unicode NFKC, encode as UTF-8
2. A new one must have at least 12 characters (code points). Offer to make one: 25 random characters from `0123456789abcdefghjkmnpqrstvwxyz` in groups of five, joined by `-`

It must never be stored. Nobody can recover it, and the app must say so before the vault is made.

### `vault.json`

```json
{
  "format": "terminal-sync",
  "version": 1,
  "vault": "<32 hex>",
  "kdf": { "name": "argon2id", "version": 19, "memoryKiB": 65536, "iterations": 3, "lanes": 4, "salt": "<16 bytes, base64>" },
  "wrapped": { "nonce": "<12 bytes, base64>", "key": "<48 bytes, base64>" }
}
```

- The vault key is 32 random bytes. It never changes for a vault
- Wrapping key: Argon2id of the passphrase with these values, 32 bytes long
- `wrapped.key`: the vault key encrypted with the wrapping key and nonce. Additional data, as ASCII: `terminal-sync/1/wrap|<vault>|argon2id|19|<memoryKiB>|<iterations>|<lanes>`
- A reader must refuse anything outside these limits before it runs Argon2: `memoryKiB` 65536 to 262144, `iterations` 3 to 10, `lanes` 1 to 4, the exact lengths above, and a file over 16 KiB. Otherwise whoever holds the token could weaken it or use up the memory
- Changing the passphrase makes a new salt and nonce, wraps the same vault key and replaces the file with `If-Match`
- A device keeps the vault key in the system's keyring or keystore, so the passphrase is only needed once per device

### `data` and `keys`

| Bytes | What |
| --- | --- |
| 0 to 3 | `TSYN` |
| 4 | Version, `1` |
| 5 | `1` for `data`, `2` for `keys` |
| 6 to 37 | Salt, 32 random bytes, new for every write |
| 38 to 49 | Nonce, 12 random bytes, new for every write |
| 50 to end | AES-256-GCM ciphertext, then the tag |

- Key: HKDF-SHA256 with the vault key as input, the salt, 32 bytes long, and as info the ASCII text `terminal-sync/1/data` or `terminal-sync/1/keys`
- Additional data: bytes 0 to 49, then the 16 bytes of the vault's id
- Plaintext: a UTF-8 JSON document with spaces added at its end until its length is a multiple of 4096
- An object over 4 MiB must be refused, and never written

## Document

```json
{
  "version": 1,
  "records": [
    { "type": "profile", "id": "…", "at": 1798373462000, "by": "<32 hex>", "value": { } },
    { "type": "profile", "id": "…", "at": 1798373462000, "by": "<32 hex>", "deleted": true }
  ]
}
```

- `type` and `id` together name a record, and must be unique in the document
- `at`: when the device's sync found the change, in milliseconds since 1970. It uses the later of its clock and 1 more than the highest `at` it has seen for the record, in the bucket or at its last sync. So a change always wins over what it was merged with, also with a wrong clock
- `by`: the id of the device that changed it, 16 random bytes in hex, made each time a device joins
- A deleted record has `deleted: true` and no `value`. It must stay in the document forever, or a device that was away would bring it back

### Unknown things must be kept

This is what lets different apps and versions share a vault:

- Types and fields an app doesn't know are written back unchanged, at every level: document, record and value
- A record whose value fails an app's own checks is not used there, but is kept unchanged and never counts as deleted
- An app that has to adjust a value to use it, such as a font size outside its limits, keeps the original in the record. The adjusted value is not a change
- An app that doesn't sync some type keeps its records
- An app changes only the fields its user changed
- An app's own extra fields go in `value.ext["<its id>"]`, such as `ext["org.example.app"]`. Others keep `ext` and don't read it
- A higher `version` in `vault.json`, byte 4 or the document means stop, change nothing and ask for an update

## Syncing

For each of `data` and, if on, `keys`:

1. Get `vault.json`. If its `vault` isn't the known one, stop with `vault_changed`. If it is gone, stop with `vault_gone`
2. Get the object with `If-None-Match`. Missing means an empty document
3. Find what changed here since the last sync, by comparing with the records saved then. Make those changes to the bucket's records, as below, and give them a new `at` and `by`
4. Merge record by record: the higher `at` wins, then the higher `by` as text. If both are equal, the bucket's one stays
5. Apply the result to the app
6. If the result differs from the bucket's document, put it with `If-Match` and the ETag from step 2, or `If-None-Match: *` if it was missing. On 412, go back to step 1, at most 5 times, with a short random wait

- A write without one of these conditions is never allowed
- If an object can't be decrypted or read, stop with `damaged` and never overwrite it
- Changes made in the app during a sync must not be lost: they are found by the next one
- What is kept between syncs is the records, ETags and device id. For `keys` that is only type, id, `at`, `by` and `deleted`, never a value
- So for `keys`, step 4 merges the bucket's records with this device's own changes and the deletions it knows. If the bucket lost a key that the user picked here and that is still here, it is added again. Any other lost key is forgotten. A record in the bucket that is older than the one known here counts as lost, and what is remembered of a record never gets an older `at`
- Turning key sync off keeps the known deletions. A deletion that the bucket doesn't have yet is still carried out
- If the app's own data was missing or unreadable, forget the saved records and join again. Otherwise everything would look deleted

### Changing a record that another device changed too

Step 3 must never send back a whole old copy, or renaming a server would undo its new address. For each record that was changed here, take the newer of the bucket's record and the one of the last sync:

- Only the fields that differ here from the last sync are changed in it, at every level of its objects. All others stay as they are there. If both devices changed the same field, this device's value is used
- A list counts as one field. An app may merge lists more finely
- `target` and `resolved` belong together. If `target` was changed here, both come from here, or the result could be a server that nobody entered. Unknown fields in them stay
- If the bucket's record already says the same, nothing is changed
- If it was deleted in the bucket and edited here, the edit wins and the record is back, whole. A deletion is easily repeated, a lost edit is not
- If it was deleted here, it is deleted, also when another device edited it

The section `changes` of the test values has these cases.

### A write without an answer

A connection can break after a write arrived, or before. So before each write of `data` a device saves what it sends: each changed record's type, id, `at`, `by` and value. It forgets that after an answer, also after a 412. If there was no answer, the next sync first finds out what happened:

- If the bucket has one of these records with the same `at` and `by`, the whole write arrived. All of it counts as synced, and what differs in the bucket now is newer
- If the bucket's record is older than the one sent, that change didn't arrive and is made again
- Otherwise another device wrote later, and nothing proves either case. Then it goes field by field: where the bucket still has the value from before the change, the change is made again. Any other value there is newer and stays
- If there was no record at the last sync, a setting had its default value before the change. So an entry added to a map such as `ai.efforts` is added again beside another device's entries. For any other type, and for a device that was still joining, the bucket's record stays as it is
- What the user changed here after the write is a new change in every case

These limits are accepted when nothing proves the arrival:

- If another device put exactly the old value back, the change is made again
- If another device deleted the record, the deletion stays and the edit that was sent is lost. A new edit by the user brings the record back
- If the change sent was a deletion and another device changed the record, the record stays. The user can delete it again

### What arrives is untrusted

- Nothing that arrives may run, connect or open by itself. The user starts it
- Names and addresses are checked like typed ones. A host or user that starts with `-`, or has spaces, control characters or any of ``'"`$;&<>|(){}``, must not be used or written
- Whether a key has a passphrase is read from the key itself, not only from `encrypted`
- A document with two records of the same type and id is `damaged`

### Joining

The first sync of a device has no saved records. It is joining until that sync has finished, also after a 412. If its first write got no answer, the rules above apply, so what the user changed since isn't undone:

- The bucket wins where both have a record
- What only this device has is added. A setting that still has its default value is not
- A deleted record deletes nothing here. If this device has the item, it is added again
- Turning a type on again later works the same way for that type

### Making a vault and starting over

- Make: put `vault.json` with `If-None-Match: *`. On 412 there is a vault already, so join it instead
- Start over: put a new `vault.json` with a new vault id, vault key and salt, using `If-Match`, then write this device's data, then delete the objects of the old vault. It needs a clear confirmation: every other device has to join again, and keys that are only in the bucket are lost
- Before it replaces `vault.json`, a device saves what it needs to finish or give up after being cut off: the new vault key and both vault ids. A vault of a newer version must not be replaced
- Turning sync off on a device removes its credentials, vault key and saved records. Its profiles, settings and key files stay, and so does the bucket

## Records in `data`

### `profile`

```json
{
  "name": "Web", "group": "Work", "icon": "server", "color": "#3b7dd8", "fixedTitle": false,
  "target": {
    "type": "ssh", "host": "web", "user": "", "port": null, "identityFiles": ["~/.ssh/web"],
    "jumps": [{ "type": "profile", "id": "…" }, { "type": "address", "host": "…", "user": "", "port": null, "identityFiles": [] }]
  },
  "resolved": {
    "host": "10.0.0.5", "user": "admin", "port": 22, "keys": ["SHA256:…"],
    "jumps": [{ "host": "…", "user": "…", "port": 22, "keys": [] }]
  }
}
```

- `icon`: `terminal`, `server`, `key` or `monitor`. `color`: `#rrggbb` or empty
- `target` is what the user entered. `host` can be a name that only this user's `~/.ssh/config` knows, an empty `user` and a null `port` mean "as ssh decides", and `jumps` go nearest first. The other type is `{ "type": "local", "program", "args", "cwd" }`
- Paths in the home folder are written with `~/`, everywhere in the document, also when a whole argument in `args` is one. A reader expands `~/` in `program`, `args`, `cwd` and `identityFiles`
- `resolved` is where that really leads, for apps without that `~/.ssh/config`: address, user, port, the fingerprints of the keys ssh would try and that exist, and the whole way there, nearest first, with the jump hosts of jump hosts. It has no `jumps` of its own inside a jump
- `resolved` is null for `local`, and when it can't be known, for example with a `ProxyCommand`
- `resolved.jumps` is always there, and may only be empty when `target.jumps` is. A reader must treat a `resolved` that breaks this as null, or it would connect past a jump host
- An app that changes `target.jumps` keeps the entries of the hops that stay as they were, with their `identityFiles` and unknown fields
- When a device's user changes the `target` of a profile that others jump through, that device also makes a new `resolved` for those others, or they would still lead to the old address. Their `target` stays. If another device changed the `target` of one of them meanwhile, the bucket's `resolved` stays for it
- Nothing else but a change of its own `target` makes a new `resolved`. A difference in `resolved` alone is not a change, or two computers with different ssh settings would never agree
- An app that changes the address, user, port or jump hosts writes both `target` and `resolved`

### `setting`

The id is the setting's name and the value is `{ "value": … }`:

`appearance`, `theme`, `fontFamily`, `fontSize`, `fontWeight`, `fontWeightBold`, `linePadding`, `ligatures`, `minimumContrast`, `cursorStyle`, `cursorBlink`, `copyOnSelect`, `rightClick`, `scrollbackLines`, `restoreTabs`, `tabLayout`, `ai.baseUrl`, `ai.model`, `ai.efforts`, `ai.favourites`

Setting something back to its default is a change like any other, not a deletion.

### `theme` and `shortcut`

- `theme`: the id is the theme's id, the value is the theme without it. The built-in theme is never synced
- `shortcut`: the id is the action, the value is `{ "keys": ["Ctrl+Shift+T"] }`. Going back to the default keys deletes the record

## Records in `keys`

Off by default on every device. The user picks each key that goes in. Saving or importing a key from the bucket doesn't count as picking it.

### `ssh-key`

The id is the public key's fingerprint, `SHA256:` and unpadded base64, as `ssh-keygen -l` shows it. So the same key on two computers is one record.

```json
{ "name": "id_ed25519", "path": "~/.ssh/id_ed25519", "publicKey": "ssh-ed25519 AAAA…", "privateKey": "-----BEGIN OPENSSH PRIVATE KEY-----\n…", "encrypted": false }
```

- `privateKey` is the file's text as it is, up to 64 KiB. A key with a passphrase of its own keeps it, and `encrypted` says so
- A reader must check that `privateKey` is a private key, that `publicKey` has the record's fingerprint, and, when the key has no passphrase, that both belong together
- `path` is only a wish. A reader that saves files must only accept `~/.ssh/<name>` where the name has only letters, digits, `.`, `_` and `-`, doesn't start with `.` or `-`, doesn't end with `.pub`, and isn't `config`, `environment`, `rc`, or a name starting with `authorized_keys` or `known_hosts`
- A file that is already there must never be replaced. A different key gets another name
- Adding a key must never replace a record of the same fingerprint that isn't deleted. The other copy may have a passphrase that this one doesn't
- Deleting the record means "no longer in the bucket". Devices keep the copy they have
- A device brings in each key once. If the user removes it there, it doesn't come back by itself

### `ai-key`

The id is the AI server's origin, such as `https://ai.example.com`. The value is `{ "key": "…" }`. It is only ever sent to that origin.

## Errors

| Code | When | What the user reads |
| --- | --- | --- |
| `offline` | No connection, timeout, 5xx or 429 | Not connected. Changes are kept and synced later |
| `refused` | 401 or 403 | Cloudflare refused the token. Enter a new one |
| `clock` | 403 with `RequestTimeTooSkewed` | This device's clock is wrong |
| `no_bucket` | 404 with `NoSuchBucket` | This bucket doesn't exist |
| `bad_address`, `bad_code` | Before anything is sent | The address or setup code isn't valid |
| `wrong_passphrase` | `wrapped.key` doesn't open | Wrong passphrase |
| `vault_changed` | Another vault id | Sync was started over on another device. Enter its passphrase |
| `vault_gone` | `vault.json` is missing | The synced data was deleted. Nothing here was changed |
| `damaged` | Not decryptable or not valid | The synced data can't be read. Nothing was changed |
| `newer_version` | A higher version | Update this app |
| `too_large` | Over 4 MiB | There is too much to sync |
| `busy` | Five 412 in a row | Another device is syncing. Trying again soon |
| `failed` | Any other answer, such as 400 | Something went wrong. Nothing was changed |

Only `offline` and `busy` are tried again by themselves. A new token must be possible without joining again.
