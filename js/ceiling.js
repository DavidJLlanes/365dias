import * as THREE from 'three';
import { GALLERY_CONFIG } from './config.js?v=24';
import { createCeilingMaterial } from './finishes.js?v=24';
import { getSpotlightRig } from './spotlights.js?v=24';

/**
 * Techo alto de la sala y varillas de las que cuelga el carril de focos.
 * Sólo se ve desde dentro: desde la vista cenital se desvanece (update(fade)).
 */
export function createGalleryCeiling(scene, finish) {
  const arch = GALLERY_CONFIG.architecture;
  const rig = getSpotlightRig();
  const wallRadius = GALLERY_CONFIG.ringRadius + GALLERY_CONFIG.wallOffset;
  const group = new THREE.Group();

  // Plano del techo (cara hacia abajo: desde arriba es invisible)
  const ceilingMat = createCeilingMaterial(finish);
  const ceiling = new THREE.Mesh(new THREE.CircleGeometry(wallRadius + 0.05, 256), ceilingMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = arch.ceilingY;
  ceiling.frustumCulled = false;
  group.add(ceiling);

  // Varillas de cuelgue del carril
  const s = GALLERY_CONFIG.spotlights;
  const top = arch.ceilingY;
  const bottom = rig.railY + s.trackHeight;
  const rodGeo = new THREE.CylinderGeometry(0.018, 0.018, top - bottom, 6, 1, true);
  const rodMat = new THREE.MeshBasicMaterial({ color: arch.rodColor, transparent: true });
  const every = Math.max(1, arch.rodEvery);
  const rodCount = Math.floor(rig.count / every);
  const rods = new THREE.InstancedMesh(rodGeo, rodMat, rodCount);
  const m = new THREE.Matrix4();
  for (let i = 0; i < rodCount; i++) {
    // A mitad de camino entre dos focos, para que no tapen ningún proyector
    const a = ((i * every + every / 2) / rig.count) * Math.PI * 2;
    m.makeTranslation(rig.railRadius * Math.sin(a), (top + bottom) / 2, -rig.railRadius * Math.cos(a));
    rods.setMatrixAt(i, m);
  }
  rods.instanceMatrix.needsUpdate = true;
  rods.frustumCulled = false;
  group.add(rods);

  scene.add(group);

  return {
    group,
    update(fade) {
      const visible = fade > 0.01;
      group.visible = visible;
      if (!visible) return;
      ceilingMat.uniforms.uOpacity.value = fade;
      ceilingMat.depthWrite = fade > 0.995;
      rodMat.opacity = fade;
      rodMat.depthWrite = fade > 0.995;
    }
  };
}
