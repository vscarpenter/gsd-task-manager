/// <reference path="../pb_data/types.d.ts" />
// Revoke all OTHER sessions while keeping the calling device signed in (used
// after Passphrase Change or Full DEK Rotation). Reloads the user inside the
// transaction and mints the new JWT only AFTER commit.

routerAdd(
  "POST",
  "/api/gsd/sessions/revoke-others",
  (e) => {
    const userId = e.auth.id;
    let rotatedUser = null;
    e.app.runInTransaction((txApp) => {
      const txUser = txApp.findRecordById("users", userId);
      txUser.refreshTokenKey();
      txApp.saveNoValidate(txUser);
      rotatedUser = txUser;
    });
    const token = rotatedUser.newAuthToken();
    return e.json(200, { token });
  },
  $apis.requireAuth("users"),
);
