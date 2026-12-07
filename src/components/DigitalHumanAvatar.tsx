import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { AvatarConfig, AvatarExpression } from '../shared/types';
import { computeFacialPose } from '../avatar/lipSync';

interface DigitalHumanAvatarProps {
  config: AvatarConfig;
  expression: AvatarExpression;
  isSpeaking: boolean;
  audioEnergyRef?: React.MutableRefObject<number>;
  className?: string;
  compact?: boolean;
}

const OUTFIT_COLORS: Record<
  AvatarConfig['outfit'],
  { jacket: number; lapel: number; shirt: number; tie: number; accent: number }
> = {
  navy_suit: { jacket: 0x13203d, lapel: 0x1b2d56, shirt: 0xeaf0f8, tie: 0x2563eb, accent: 0x60a5fa },
  slate_blazer: { jacket: 0x1e293b, lapel: 0x2b3a4f, shirt: 0xe2e8f0, tie: 0x4f46e5, accent: 0x818cf8 },
  teal_turtleneck: { jacket: 0x111827, lapel: 0x1f2937, shirt: 0x0f766e, tie: 0x0d9488, accent: 0x2dd4bf },
};

function createIrisTexture(accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 256, 256);

    const cx = 128;
    const cy = 128;
    const irisGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, 56);
    irisGrad.addColorStop(0, '#090e1c');
    irisGrad.addColorStop(0.32, '#1d3557');
    irisGrad.addColorStop(0.76, `#${accentHex.toString(16).padStart(6, '0')}`);
    irisGrad.addColorStop(1, '#0f172a');

    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fillStyle = irisGrad;
    ctx.fill();

    ctx.strokeStyle = 'rgba(186, 220, 255, 0.25)';
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 36; i += 1) {
      const a = (i / 36) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 20, cy + Math.sin(a) * 20);
      ctx.lineTo(cx + Math.cos(a) * 53, cy + Math.sin(a) * 53);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, 21, 0, Math.PI * 2);
    ctx.fillStyle = '#050811';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx - 12, cy - 12, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSkinBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 124 + ((i * 31) % 10);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function DigitalHumanAvatar({
  config,
  expression,
  isSpeaking,
  audioEnergyRef,
  className = '',
  compact = false,
}: DigitalHumanAvatarProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState(false);

  const stateRef = useRef({
    config,
    expression,
    isSpeaking,
  });
  stateRef.current = { config, expression, isSpeaking };

  const materialUpdaterRef = useRef<((cfg: AvatarConfig) => void) | null>(null);

  useEffect(() => {
    materialUpdaterRef.current?.(config);
  }, [config]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const probeCanvas = document.createElement('canvas');
    const glProbe = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!glProbe) {
      setWebglError(true);
      return;
    }
    const ext = glProbe.getExtension('WEBGL_debug_renderer_info');
    const gpuStr = String(glProbe.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : glProbe.RENDERER));
    glProbe.getExtension('WEBGL_lose_context')?.loseContext();
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuStr);

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 260);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060b19);
    scene.fog = new THREE.FogExp2(0x060b19, 0.065);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 30);
    camera.position.set(0, 1.44, compact ? 2.28 : 2.1);
    camera.lookAt(0, 1.35, 0);

    // 3-Point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xbfdbfe, 0x172554, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff3e6, 2.0);
    keyLight.position.set(2.1, 3.0, 2.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.75);
    fillLight.position.set(-2.2, 1.6, 1.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x3b82f6, 1.35);
    rimLight.position.set(-2.0, 2.2, -2.1);
    scene.add(rimLight);

    // Subtle Studio Halo Ring framed cleanly inside viewport
    const haloGeom = new THREE.TorusGeometry(0.56, 0.009, 14, 72);
    const haloMat = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.7,
      transparent: true,
      opacity: 0.55,
    });
    const haloMesh = new THREE.Mesh(haloGeom, haloMat);
    haloMesh.position.set(0, 1.43, -0.45);
    scene.add(haloMesh);

    // Materials
    const skinBump = createSkinBumpTexture();
    const skinMat = new THREE.MeshPhysicalMaterial({
      color: 0xdca484,
      roughness: 0.55,
      metalness: 0.0,
      clearcoat: 0.06,
      clearcoatRoughness: 0.7,
      bumpMap: skinBump,
      bumpScale: 0.003,
    });

    const lipMat = new THREE.MeshPhysicalMaterial({
      color: 0xb6685e,
      roughness: 0.4,
      metalness: 0.0,
      clearcoat: 0.24,
      clearcoatRoughness: 0.38,
    });

    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x151924,
      roughness: 0.65,
      metalness: 0.1,
    });

    const initialOutfit = OUTFIT_COLORS[stateRef.current.config.outfit];
    const jacketMat = new THREE.MeshStandardMaterial({
      color: initialOutfit.jacket,
      roughness: 0.76,
      metalness: 0.08,
    });

    const lapelMat = new THREE.MeshStandardMaterial({
      color: initialOutfit.lapel,
      roughness: 0.7,
      metalness: 0.1,
    });

    const shirtMat = new THREE.MeshStandardMaterial({
      color: initialOutfit.shirt,
      roughness: 0.6,
      metalness: 0.02,
    });

    const tieMat = new THREE.MeshStandardMaterial({
      color: initialOutfit.tie,
      roughness: 0.45,
      metalness: 0.18,
    });

    const accentMat = new THREE.MeshStandardMaterial({
      color: initialOutfit.accent,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.75,
    });

    const irisTexture = createIrisTexture(0x2563eb);
    irisTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const eyeMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: irisTexture,
      roughness: 0.06,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });

    // Root Avatar Group
    const avatarRoot = new THREE.Group();
    scene.add(avatarRoot);

    // Tailored Torso & Anatomically Sloped Shoulders
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, 0.88, 0);
    avatarRoot.add(torsoGroup);

    const upperTorso = new THREE.Mesh(new THREE.SphereGeometry(0.32, 32, 24), jacketMat);
    upperTorso.position.set(0, 0.08, -0.02);
    upperTorso.scale.set(1.22, 0.92, 0.66);
    torsoGroup.add(upperTorso);

    const chestLower = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.25, 0.42, 28), jacketMat);
    chestLower.position.set(0, -0.08, -0.02);
    chestLower.scale.set(1.26, 1, 0.66);
    torsoGroup.add(chestLower);

    // Tapered left/right shoulders + upper arms
    const shoulderCapGeom = new THREE.CapsuleGeometry(0.088, 0.2, 10, 18);
    const leftShoulder = new THREE.Mesh(shoulderCapGeom, jacketMat);
    leftShoulder.position.set(-0.31, 0.14, -0.02);
    leftShoulder.rotation.z = 0.48;
    const rightShoulder = new THREE.Mesh(shoulderCapGeom, jacketMat);
    rightShoulder.position.set(0.31, 0.14, -0.02);
    rightShoulder.rotation.z = -0.48;
    torsoGroup.add(leftShoulder, rightShoulder);

    // Shirt collar & V-opening
    const shirtCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.105, 0.075, 24), shirtMat);
    shirtCollar.position.set(0, 0.30, 0.005);
    torsoGroup.add(shirtCollar);

    const shirtV = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.26, 4), shirtMat);
    shirtV.rotation.z = Math.PI;
    shirtV.rotation.y = Math.PI / 4;
    shirtV.position.set(0, 0.19, 0.148);
    shirtV.scale.set(1.05, 1, 0.38);
    torsoGroup.add(shirtV);

    // Tailored Lapels + Tie
    const lapelGeom = new THREE.BoxGeometry(0.055, 0.26, 0.028);
    const leftLapel = new THREE.Mesh(lapelGeom, lapelMat);
    leftLapel.position.set(-0.075, 0.19, 0.165);
    leftLapel.rotation.z = -0.27;
    leftLapel.rotation.y = 0.24;
    const rightLapel = new THREE.Mesh(lapelGeom, lapelMat);
    rightLapel.position.set(0.075, 0.19, 0.165);
    rightLapel.rotation.z = 0.27;
    rightLapel.rotation.y = -0.24;
    torsoGroup.add(leftLapel, rightLapel);

    const tieKnot = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.036, 0.028), tieMat);
    tieKnot.position.set(0, 0.265, 0.175);
    tieKnot.rotation.z = Math.PI / 4;
    const tieBlade = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.2, 4), tieMat);
    tieBlade.position.set(0, 0.155, 0.178);
    tieBlade.rotation.y = Math.PI / 4;
    tieBlade.scale.set(0.95, 1, 0.3);
    torsoGroup.add(tieKnot, tieBlade);

    const lapelPin = new THREE.Mesh(new THREE.OctahedronGeometry(0.015, 0), accentMat);
    lapelPin.position.set(0.11, 0.20, 0.185);
    torsoGroup.add(lapelPin);

    // Neck
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.082, 0.19, 24), skinMat);
    neck.position.set(0, 1.24, -0.005);
    avatarRoot.add(neck);

    // Head Pivot
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 1.32, 0);
    avatarRoot.add(headPivot);

    // Proportional Oval Head & Smooth Jawline
    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.178, 36, 32), skinMat);
    cranium.position.set(0, 0.168, 0);
    cranium.scale.set(0.89, 1.12, 0.96);
    headPivot.add(cranium);

    // Articulated Jaw (tapered smoothly into cranium)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.098, 0.018);
    headPivot.add(jawPivot);

    const jawMesh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 28, 22), skinMat);
    jawMesh.position.set(0, -0.032, 0.036);
    jawMesh.scale.set(0.86, 0.86, 0.88);
    jawPivot.add(jawMesh);

    // Nose (refined bridge + tip)
    const noseBridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.052, 8, 12), skinMat);
    noseBridge.position.set(0, 0.148, 0.168);
    noseBridge.rotation.x = -0.24;
    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 14), skinMat);
    noseTip.position.set(0, 0.118, 0.182);
    headPivot.add(noseBridge, noseTip);

    // Ears
    const earGeom = new THREE.SphereGeometry(0.03, 14, 12);
    const leftEar = new THREE.Mesh(earGeom, skinMat);
    leftEar.position.set(-0.16, 0.145, -0.01);
    leftEar.scale.set(0.42, 1.15, 0.68);
    const rightEar = leftEar.clone();
    rightEar.position.x = 0.16;
    headPivot.add(leftEar, rightEar);

    // Layered Hair (crown + side temples + sculpted front sweep)
    const hairCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.184, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat,
    );
    hairCrown.position.set(0, 0.182, -0.014);
    hairCrown.rotation.x = -0.34;
    hairCrown.scale.set(0.92, 1.1, 0.99);
    headPivot.add(hairCrown);

    const sideHairGeom = new THREE.CapsuleGeometry(0.034, 0.085, 8, 12);
    const leftSideHair = new THREE.Mesh(sideHairGeom, hairMat);
    leftSideHair.position.set(-0.142, 0.215, 0.028);
    leftSideHair.rotation.z = 0.18;
    leftSideHair.rotation.x = 0.22;
    const rightSideHair = new THREE.Mesh(sideHairGeom, hairMat);
    rightSideHair.position.set(0.142, 0.215, 0.028);
    rightSideHair.rotation.z = -0.18;
    rightSideHair.rotation.x = 0.22;
    headPivot.add(leftSideHair, rightSideHair);

    const hairFront = new THREE.Mesh(new THREE.SphereGeometry(0.142, 24, 18), hairMat);
    hairFront.position.set(0.015, 0.305, 0.052);
    hairFront.scale.set(1.05, 0.45, 0.72);
    hairFront.rotation.z = -0.14;
    hairFront.rotation.x = 0.25;
    headPivot.add(hairFront);

    // Cyber Visor / Earpiece (visible in 'cyber' style)
    const cyberVisorGroup = new THREE.Group();
    const cyberPiece = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.068, 0.1), accentMat);
    cyberPiece.position.set(0.168, 0.155, 0.035);
    const cyberBridge = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.007, 8, 32, Math.PI * 0.52), accentMat);
    cyberBridge.position.set(0, 0.175, 0.02);
    cyberBridge.rotation.x = Math.PI * 0.45;
    cyberBridge.rotation.z = -Math.PI * 0.26;
    cyberVisorGroup.add(cyberPiece, cyberBridge);
    cyberVisorGroup.visible = stateRef.current.config.style === 'cyber';
    headPivot.add(cyberVisorGroup);

    // Executive Glasses (visible in 'executive' style)
    const glassesGroup = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.88, roughness: 0.18 });
    const leftRim = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.0028, 10, 28), frameMat);
    leftRim.position.set(-0.056, 0.168, 0.164);
    const rightRim = leftRim.clone();
    rightRim.position.x = 0.056;
    const bridgeBar = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.0035, 0.0035), frameMat);
    bridgeBar.position.set(0, 0.172, 0.165);
    glassesGroup.add(leftRim, rightRim, bridgeBar);
    glassesGroup.visible = stateRef.current.config.style === 'executive';
    headPivot.add(glassesGroup);

    // Eyes & Eyelids
    const eyeGeom = new THREE.SphereGeometry(0.0235, 22, 18);
    const leftEye = new THREE.Mesh(eyeGeom, eyeMat);
    leftEye.position.set(-0.056, 0.168, 0.141);
    leftEye.rotation.y = -Math.PI / 2;

    const rightEye = new THREE.Mesh(eyeGeom, eyeMat);
    rightEye.position.set(0.056, 0.168, 0.141);
    rightEye.rotation.y = -Math.PI / 2;
    headPivot.add(leftEye, rightEye);

    const lidGeom = new THREE.SphereGeometry(0.0258, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const leftUpperLid = new THREE.Mesh(lidGeom, skinMat);
    leftUpperLid.position.copy(leftEye.position);
    leftUpperLid.rotation.x = -0.78;
    const rightUpperLid = new THREE.Mesh(lidGeom, skinMat);
    rightUpperLid.position.copy(rightEye.position);
    rightUpperLid.rotation.x = -0.78;
    headPivot.add(leftUpperLid, rightUpperLid);

    // Eyebrows
    const browGeom = new THREE.CapsuleGeometry(0.0055, 0.042, 6, 10);
    const leftBrow = new THREE.Mesh(browGeom, hairMat);
    leftBrow.position.set(-0.056, 0.208, 0.151);
    leftBrow.rotation.z = Math.PI / 2 + 0.07;
    const rightBrow = new THREE.Mesh(browGeom, hairMat);
    rightBrow.position.set(0.056, 0.208, 0.151);
    rightBrow.rotation.z = Math.PI / 2 - 0.07;
    headPivot.add(leftBrow, rightBrow);

    // Articulated Lips & Mouth Cavity
    const mouthCavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.026, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x26090e }),
    );
    mouthCavity.position.set(0, 0.072, 0.145);
    mouthCavity.scale.set(1.15, 0.18, 0.5);
    headPivot.add(mouthCavity);

    const upperLip = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.042, 8, 14), lipMat);
    upperLip.position.set(0, 0.079, 0.16);
    upperLip.rotation.z = Math.PI / 2;
    headPivot.add(upperLip);

    const lowerLip = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.038, 8, 14), lipMat);
    lowerLip.position.set(0, 0.065, 0.157);
    lowerLip.rotation.z = Math.PI / 2;
    headPivot.add(lowerLip);

    materialUpdaterRef.current = (cfg: AvatarConfig) => {
      const palette = OUTFIT_COLORS[cfg.outfit];
      jacketMat.color.setHex(palette.jacket);
      lapelMat.color.setHex(palette.lapel);
      shirtMat.color.setHex(palette.shirt);
      tieMat.color.setHex(palette.tie);
      accentMat.color.setHex(palette.accent);
      haloMat.color.setHex(palette.accent);
      haloMat.emissive.setHex(palette.tie);
      cyberVisorGroup.visible = cfg.style === 'cyber';
      glassesGroup.visible = cfg.style === 'executive';
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const startMs = performance.now();
    let prevMs = startMs;
    let frameId = 0;
    let blinkTimer = 2.4;
    let blinkProgress = 0;
    let gazeTimer = 1.6;
    let targetGazeX = 0;
    let targetGazeY = 0;
    let currentGazeX = 0;
    let currentGazeY = 0;
    let smoothJaw = 0;
    let smoothSmile = 0.2;
    let smoothBrow = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const nowMs = performance.now();
      const dt = Math.min((nowMs - prevMs) / 1000, 0.1);
      prevMs = nowMs;
      const elapsed = (nowMs - startMs) / 1000;
      const { expression: expr, isSpeaking: speaking } = stateRef.current;

      const energy = audioEnergyRef?.current ?? 0;
      const pose = computeFacialPose({
        elapsed,
        isSpeaking: speaking,
        audioEnergy: energy,
        expression: expr,
      });

      const dampAlpha = 1 - Math.exp(-14 * dt);
      smoothJaw = THREE.MathUtils.lerp(smoothJaw, pose.jawOpen, dampAlpha);
      smoothSmile = THREE.MathUtils.lerp(smoothSmile, pose.smile, 1 - Math.exp(-8 * dt));
      smoothBrow = THREE.MathUtils.lerp(smoothBrow, pose.browLift, 1 - Math.exp(-8 * dt));

      // Head & Torso breathing
      headPivot.rotation.x = THREE.MathUtils.lerp(headPivot.rotation.x, pose.headNod, 1 - Math.exp(-6 * dt));
      headPivot.rotation.y = THREE.MathUtils.lerp(headPivot.rotation.y, pose.headTurn, 1 - Math.exp(-5 * dt));
      headPivot.rotation.z = THREE.MathUtils.lerp(headPivot.rotation.z, pose.headTilt, 1 - Math.exp(-6 * dt));
      torsoGroup.position.y = 0.88 + Math.sin(elapsed * 1.4) * 0.007;

      // Jaw & Lip Sync
      jawPivot.rotation.x = smoothJaw * 0.22;
      upperLip.position.y = 0.079 + smoothJaw * 0.006 + smoothSmile * 0.003;
      upperLip.scale.set(1, pose.mouthWidth + smoothSmile * 0.12, 1);
      lowerLip.position.y = 0.065 - smoothJaw * 0.024 + smoothSmile * 0.003;
      lowerLip.scale.set(1, pose.mouthWidth - pose.mouthRound * 0.18, 1);
      mouthCavity.scale.set(1.05 * pose.mouthWidth, 0.14 + smoothJaw * 0.9, 0.55);

      // Eyebrows
      leftBrow.position.y = 0.208 + smoothBrow * 0.011;
      rightBrow.position.y = 0.208 + smoothBrow * 0.011;
      leftBrow.rotation.z = Math.PI / 2 + 0.07 + smoothBrow * 0.08;
      rightBrow.rotation.z = Math.PI / 2 - 0.07 - smoothBrow * 0.08;

      // Natural Eye Saccades
      gazeTimer -= dt;
      if (gazeTimer <= 0) {
        gazeTimer = 1.4 + Math.random() * 2.2;
        targetGazeX = (Math.random() - 0.5) * 0.12;
        targetGazeY = (Math.random() - 0.5) * 0.07;
      }
      currentGazeX = THREE.MathUtils.lerp(currentGazeX, targetGazeX, 1 - Math.exp(-10 * dt));
      currentGazeY = THREE.MathUtils.lerp(currentGazeY, targetGazeY, 1 - Math.exp(-10 * dt));
      leftEye.rotation.y = -Math.PI / 2 + currentGazeX;
      rightEye.rotation.y = -Math.PI / 2 + currentGazeX;
      leftEye.rotation.z = currentGazeY;
      rightEye.rotation.z = currentGazeY;

      // Natural Blinking
      blinkTimer -= dt;
      if (blinkTimer <= 0) {
        blinkProgress += dt * 7.5;
        if (blinkProgress >= Math.PI) {
          blinkProgress = 0;
          blinkTimer = 2.5 + Math.random() * 3.5;
        }
      }
      const blinkAmount = blinkProgress > 0 ? Math.sin(blinkProgress) : 0;
      const lidAngle = -0.82 + blinkAmount * 0.95;
      leftUpperLid.rotation.x = lidAngle;
      rightUpperLid.rotation.x = lidAngle;

      haloMesh.rotation.z = elapsed * 0.12;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    const handleResize = () => {
      if (!container || disposed) return;
      const w = Math.max(container.clientWidth, 200);
      const h = Math.max(container.clientHeight, 220);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      irisTexture.dispose();
      skinBump.dispose();
      envTexture.dispose();
      renderer.dispose();
    };
  }, [compact]);

  if (webglError) {
    return (
      <div
        className={`flex flex-col items-center justify-center rounded-xl bg-slate-900/90 border border-slate-800 text-center p-6 ${className}`}
        data-testid="avatar-webgl-fallback"
      >
        <div className="w-20 h-20 rounded-full bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-2xl font-bold text-white mb-3">
          N
        </div>
        <p className="text-sm font-semibold text-slate-100">NASIR AI Avatar</p>
        <p className="text-xs text-slate-400 mt-1">WebGL context unavailable on this browser.</p>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      data-testid="nasir-3d-avatar"
      data-speaking={isSpeaking ? 'true' : 'false'}
      data-expression={expression}
      className={`relative w-full h-full overflow-hidden rounded-xl bg-[#060b19] ${className}`}
    />
  );
}
