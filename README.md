# GunFight Map Editor

The public [GunFight Map Editor](https://afterhoursstudiosofficial.github.io/gunfight-map-editor/) runs on GitHub Pages. The editor is published from the root of the `main` branch. Merge a reviewed website change to publish it automatically.

The [private GunFight-Maps repository](https://github.com/AfterHoursStudiosOfficial/GunFight-Maps) stores maps and map pull requests. Only the editor code and its built-in practice layout belong here.

## Map workflow

1. Open **Maps on GitHub** and sign in with your existing repository collaborator account.
2. Open a `*.map.json` file under `maps/`, then paste its raw JSON into **Import JSON** in the editor.
3. Save edits locally, copy the JSON and commit it in GitHub, or ask your GitHub-connected AI to edit the private map file. Review proposed changes under **Map drafts**. Merged changes appear on the private repo's `main` branch.
4. To see published map updates in the visual editor while it remains open, use **Connect** with a GitHub App user token or the repository owner's own fine-grained token. Scope it to **GunFight-Maps** with **Contents: Read-only**. It is kept in tab memory and sent only to GitHub's API. Closing or reloading the tab clears it. GitHub fine-grained personal tokens do not support outside collaborators on this personal repository. A GitHub App with per-user authorization is needed for collaborators to use the embedded auto-refresh with their own accounts.

### Watching a map in progress

After connecting, use the **Map** dropdown to switch between maps. For a map named `maps/map-a.map.json`, have Codex push checkpoints to `map-draft/map-a`. The dropdown shows that branch as the working draft for Map A while it exists. Use a different branch for each map. Merged maps also appear in the dropdown, and an open map checks for pushed updates every 25 seconds while its tab is visible. Local canvas edits are kept when a new GitHub revision arrives. GitHub commits provide the preview history.

## Website workflow

The root files control the published editor. Use a GitHub branch or fork and submit a pull request. Contributors who need direct branch writes should be invited to this repository separately.

| File | Contents |
| --- | --- |
| `index.html` | Panels, labels, and controls |
| `style.css` | Layout and styling |
| `app.js` | Canvas, inspector, drafts, and library behavior |
| `model.js` | Map format and object types |
| `github.js` | Read-only private map library access |
