# Hosted invitation setup — owner-controlled

The built-in Supabase admin invite email can confirm the email but redirects
with an implicit session fragment that the web SSR app cannot use. This route
uses the provider's one-time token hash instead, only submitted by an explicit
password-setup form. The server uses an isolated non-persistent Auth client,
validates the invite with type `invite`, validates the user and password,
revokes its temporary session locally, and directs the recipient to login.

## Staging rollout (after owner approval of the preview)

1. Verify the new Preview build points to TFH Staging, not production. Verify
   the exact branch preview origin is navigable. Preserve old redirect entries,
   and approve the exact staging Site URL and `/auth/callback`,
   `/auth/recovery-callback`, root and `/auth/invite` entries as applicable.
2. Save the existing **Invite user** template privately for rollback. With the
   owner’s separate approval, change only that template in TFH Staging:

   ```html
   <h2>You're invited to The Fat Killer</h2>
   <p>Finish setting up your account and create a password.</p>
   <p><a href="{{ .SiteURL }}/auth/invite#token_hash={{ .TokenHash }}">Accept invitation</a></p>
   <p>If you did not expect this invitation, you can ignore this email.</p>
   ```

   Do not put session/access tokens or email addresses in the URL. Do not
   change signup, password recovery, SMTP, email rate limits or production.
3. Send one new invitation to an approved synthetic address within the provider
   email quota. Confirm the link opens the new page, the fragment is removed
   from browser history, and the token remains unused until submitting.
4. Attempt invalid and mismatched passwords before a valid submission. Confirm
   the invitation still works; complete password setup, verify login, verify
   plan entitlement and onboarding, and verify a reused link is rejected.
   Confirm unauthenticated direct access and a non-invitation token cannot
   change credentials. Verify old signup and recovery still work.
5. Test mobile and desktop layout, keyboard/focus, accessibility, and logout.
   Never capture token hashes, passwords or session tokens in QA artifacts.
6. Only after full staging acceptance and owner authorization may the
   production **Invite user** template be updated, after the route is live.
   Roll back by restoring the previous Invite user template if necessary.

Already-consumed invitations cannot be replayed. Confirmed invitees who had no
opportunity to create a password should use the existing secure recovery flow
after the email quota permits. No Auth settings or template changes are part
of the code deployment itself.
