# GunFight Map Editor

The public [GunFight Map Editor](https://afterhoursstudiosofficial.github.io/gunfight-map-editor/) runs on GitHub Pages. The editor is published from the root of the `main` branch. Merge a reviewed website change to publish it automatically.

The [private GunFight-Maps repository](https://github.com/AfterHoursStudiosOfficial/GunFight-Maps) stores maps and map pull requests. Only the editor code and its built-in practice layout belong here.

## Map workflow

1. Open **Maps on GitHub** and sign in with your existing repository collaborator account.
2. Open a `*.map.json` file under `maps/`, then paste its raw JSON into **Import JSON** in the editor.
3. Save edits locally, copy the JSON and commit it in GitHub, or ask your GitHub-connected AI to edit the private map file. Review proposed changes under **Map drafts**. Merged changes appear on the private repo's `main` branch.
4. Use **Sign in with GitHub** to load the shared map list from the private repo. Each collaborator authorizes the review app with their own GitHub account.

### Watching a map in progress

After connecting, use the **Map** dropdown to switch between maps. For a map named `maps/map-a.map.json`, have Codex push checkpoints to `map-draft/map-a`. The dropdown shows that branch as the working draft for Map A while it exists. Use a different branch for each map. Merged maps also appear in the dropdown, and an open map checks for pushed updates every 25 seconds while its tab is visible. Local canvas edits are kept when a new GitHub revision arrives. GitHub commits provide the preview history.

### Detailed 3D maps

Use **Open GLB** to preview a local model, or publish a self-contained `maps/<map-slug>.glb` to the private repository. A matching `map-draft/<map-slug>` branch updates the 3D preview before merge. When an existing GLB is already in the repository, `maps/<map-slug>.preview.json` can point to it in the same branch, for example `{"model":"game-files/map-a/godot/assets/maps/map-a.glb"}`. Keep the original Godot scene, scripts, lighting configuration, and other assets intact.

The 3D view shows the geometry and textures exported into the GLB. Orbit, pan, zoom or use keyboard free fly. Click a mesh or named object to outline, inspect, or isolate it. For some merged meshes, the viewer selects the connected surface at the click. Lighting, wireframe and roof controls affect the preview. Make edits in Codex or Godot, then push the updated GLB. Models downloaded through the GitHub Contents API must be under 100 MB and self-contained. If an original uses Git LFS or exceeds the limit, publish a smaller GLB preview alongside it. A map with both a GLB preview and a 2D plan appears once in the shared dropdown, with the 3D preview first.

On phones, **Maps & tools** opens a scrollable drawer; **Done**, tapping outside, or Escape closes it. The map stays visible by default, and rendering statistics are optional in 3D controls. The bottom bar switches between **Orbit**, **Pan**, and **Fly**, with zoom and camera reset buttons. In Orbit or Pan, drag with one finger and use two fingers to pan or pinch to zoom. In Fly, drag the scene to look and hold the arrow buttons to move, including Up and Down for height. Movement stops when buttons are released or the page loses focus. The compact layout also supports phone landscape. Desktop tools can be collapsed with the same Maps & tools button.

For models with sky domes, distant scenery, or enclosed interiors, a preview descriptor can include `view.camera` with a `target` of `[x, y, z]` in meters and an `orbit` of `[azimuth, polar angle, radius]` in degrees, degrees, and meters. **Reset camera** returns to the selected view. **Hide roof** is available when the GLB has named roof or ceiling nodes, or when the descriptor supplies `view.cutawayHeight` in meters. That height also clips merged geometry above the cut. `view.hiddenNodes` can omit exported nodes from the browser preview by their zero-based glTF indices. When using it, include the GLB's `view.sourceBytes` and `view.nodeCount`, and update all three when replacing the export.

For a map with its own interactive walkthrough, its private preview descriptor can use `{"viewerUrl":"https://preview-host.example.ts.net/path/"}`. The embedded frame includes the original walkthrough controls, and **Open walkthrough** opens the same view directly. Each collaborator needs access to the preview host. Update the walkthrough at its own host and push a checkpoint on the map branch. **Refresh** also reloads the selected walkthrough.

## Map board

**Map board** in the editor header opens `/board` on the signed-in site. Each collaborator drags every GunFight map into Primary, Secondary, Third and Fourth tiers, with Bulk maps and Map ideas below. The tabs at the top switch between each person's list and **Compare**, a heat map of where the lists agree. Only the signed-in person can change their own list. Anyone can add a map idea.

The board reads `board/catalog.json`, `board/people.json` and `board/thumbs/<id>.webp` from the private repo's `main` branch. Each list saves to `board/lists/<github-login>.json` and shared ideas to `board/ideas.json` on the `map-board` branch, which the Worker creates from `main` on the first save. Saving needs the GitHub App's repository **Contents** permission set to **Read and write**.

## Website workflow

The root files control the published editor. Cloudflare Workers Builds deploys the signed-in editor from `main`. The GitHub Pages link remains an entry point for GitHub sign-in.

Website change requests from `@probablynotarussianspy` include publishing. Push the completed change to `main`, or open a pull request from a branch in this repository targeting `main`. The workflow marks his draft ready and squash-merges that revision when GitHub permits the merge. A commit on `main` starts the Cloudflare build and deployment.

| File | Contents |
| --- | --- |
| `index.html` | Panels, labels, and controls |
| `style.css` | Layout and styling |
| `app.js` | Canvas, inspector, drafts, and library behavior |
| `model.js` | Map format and object types |
| `github.js` | Read-only private map library access |
| `review-scene.js` | GLB rendering, 3D navigation, and object inspection |
