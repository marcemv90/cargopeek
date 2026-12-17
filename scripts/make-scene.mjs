// Builds src/scene.css, the keyframes of the loading scene (see CargoScene),
// from the timeline in src/lib/scene-css.ts. Run it after changing the scene:
//
//   npm run scene
//
// Node reads the TypeScript source as it is (type stripping), so there is
// nothing to compile first. test/scene.test.ts fails when the file is stale.
import { writeFileSync } from 'node:fs';
import { sceneCss } from '../src/lib/scene-css.ts';

writeFileSync(new URL('../src/scene.css', import.meta.url), sceneCss());
console.log('Wrote src/scene.css');
