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

### Detailed 3D maps

Use **Open GLB** to preview a local model, or publish a self-contained `maps/<map-slug>.glb` to the private repository. A matching `map-draft/<map-slug>` branch updates the 3D preview before merge. When an existing GLB is already in the repository, `maps/<map-slug>.preview.json` can point to it in the same branch, for example `{"model":"game-files/map-a/godot/assets/maps/map-a.glb"}`. Keep the original Godot scene, scripts, lighting configuration, and other assets intact.

The 3D view shows the geometry and textures exported into the GLB. It provides orbit, pan, zoom and keyboard free fly for review. Make edits in Codex or Godot, then push the updated GLB. Models downloaded through the GitHub Contents API must be under 100 MB and self-contained. If an original uses Git LFS or exceeds the limit, publish a smaller GLB preview alongside it. A map with both a GLB preview and a 2D plan appears once in the shared dropdown, with the 3D preview first.

For models with sky domes, distant scenery, or enclosed interiors, a preview descriptor can include `view.camera` with a `target` of `[x, y, z]` in meters and an `orbit` of `[azimuth, polar angle, radius]` in degrees, degrees, and meters. **Reset camera** returns to this view. `view.hiddenNodes` can omit exported nodes from the browser preview by their zero-based glTF indices. When using it, include the GLB’s `view.sourceBytes` and `view.nodeCount`, and update all three when replacing the export. The original GLB stays in the repository.

For a map with its own interactive walkthrough, its private preview descriptor can use `{"viewerUrl":"https://preview-host.example.ts.net/path/"}`. The embedded frame includes the original walkthrough controls, and **Open walkthrough** opens the same view directly. Each collaborator needs access to the preview host. Update the walkthrough at its own host and push a checkpoint on the map branch. **Refresh** also reloads the selected walkthrough.

## Website workflow

The root files control the published editor. Use a GitHub branch or fork and submit a pull request. Contributors who need direct branch writes should be invited to this repository separately.

| File | Contents |
| --- | --- |
| `index.html` | Panels, labels, and controls |
| `style.css` | Layout and styling |
| `app.js` | Canvas, inspector, drafts, and library behavior |
| `model.js` | Map format and object types |
| `github.js` | Read-only private map library access |
