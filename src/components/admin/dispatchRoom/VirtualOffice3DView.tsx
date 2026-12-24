import {Hub,wings} from '../hq/hub'
import {crew,pose} from '../hq/motion'
import {rooms} from '../hq/state'
import {useContext} from 'react'
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Activity,
  CheckCircle2,
  Maximize2,
  MessageSquarePlus,
  Minus,
  Moon,
  Plus,
  RotateCcw,
  Sun,
  X,
} from 'lucide-react';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  type AgentActivityState,
  type DispatchAgentRole,
  type DispatchPacketHandoff,
} from '../../../lib/dispatchRoom/types';

interface VirtualOffice3DViewProps {
  agents: Record<DispatchAgentRole, AgentActivityState>;
  activeHandoffs: DispatchPacketHandoff[];
  selectedRole: DispatchAgentRole;
  onSelectRole: (role: DispatchAgentRole) => void;
  onFocusComposer?: () => void;
  activityFeed?: Array<{ id: string; role: DispatchAgentRole; text: string; time: string }>;
}

interface DeskLayout3D {
  role: DispatchAgentRole;
  x: number;
  z: number;
  rotY: number;
  rugColor: string;
  dividerColor: string;
  accessory: 'glasses' | 'headset' | 'cap' | 'none';
  skinColor: string;
}

const DESK_LAYOUT_3D: DeskLayout3D[] = [
  // Row 1 (Back Executive & Research Wing)
  { role: 'chief_dispatcher', x: -5.4, z: -3.6, rotY: 0, rugColor: '#DBEAFE', dividerColor: '#93C5FD', accessory: 'glasses', skinColor: '#F6C8A5' },
  { role: 'knowledge_curator', x: -1.8, z: -3.6, rotY: 0, rugColor: '#EDE9FE', dividerColor: '#C4B5FD', accessory: 'glasses', skinColor: '#FDE2CC' },
  { role: 'data_specialist', x: 1.8, z: -3.6, rotY: 0, rugColor: '#E0F2FE', dividerColor: '#7DD3FC', accessory: 'headset', skinColor: '#F1C29B' },
  { role: 'source_hunter', x: 5.4, z: -3.6, rotY: 0, rugColor: '#CCFBF1', dividerColor: '#5EEAD4', accessory: 'none', skinColor: '#FDE2CC' },

  // Row 2 (Center Drafting, Writing & QA Wing)
  { role: 'outline_architect', x: -5.4, z: 0.4, rotY: 0, rugColor: '#E0E7FF', dividerColor: '#A5B4FC', accessory: 'none', skinColor: '#F6C8A5' },
  { role: 'academic_writer', x: -1.8, z: 0.4, rotY: 0, rugColor: '#DBEAFE', dividerColor: '#60A5FA', accessory: 'glasses', skinColor: '#FDE2CC' },
  { role: 'rubric_auditor', x: 1.8, z: 0.4, rotY: 0, rugColor: '#FEF3C7', dividerColor: '#FCD34D', accessory: 'glasses', skinColor: '#EAC096' },
  { role: 'integrity_humanizer', x: 5.4, z: 0.4, rotY: 0, rugColor: '#FFE4E6', dividerColor: '#FDA4AF', accessory: 'headset', skinColor: '#F6C8A5' },

  // Row 3 (Front Publishing & Presentation Studio)
  { role: 'word_formatter', x: -2.4, z: 4.3, rotY: 0, rugColor: '#D1FAE5', dividerColor: '#6EE7B7', accessory: 'cap', skinColor: '#FDE2CC' },
  { role: 'slide_architect', x: 2.4, z: 4.3, rotY: 0, rugColor: '#F3E8FF', dividerColor: '#C084FC', accessory: 'cap', skinColor: '#F1C29B' },
];

const STATUS_DOT: Record<AgentActivityState['status'], string> = {
  running: '#2563EB',
  walking: '#7C3AED',
  completed: '#10B981',
  waiting_user: '#F59E0B',
  error: '#E11D48',
  queued: '#6366F1',
  idle: '#94A3B8',
  skipped: '#CBD5E1',
};

function makeWallSignTexture(title: string, subtitle: string, bg: string, fg: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
  ctx.fillStyle = fg;
  ctx.font = '800 54px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 66);
  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 22px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(subtitle, 256, 118);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawMonitorCanvas(
  canvas: HTMLCanvasElement,
  role: DispatchAgentRole,
  status: AgentActivityState['status'],
  progressPct: number,
  tick: number
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const seat = OFFICE_ROSTER[role];

  ctx.fillStyle =
    status === 'running'
      ? '#0A1E46'
      : status === 'completed'
        ? '#064E3B'
        : status === 'error'
          ? '#4C0519'
          : '#1E293B';
  ctx.fillRect(0, 0, w, h);

  // Top bar
  ctx.fillStyle = seat.primaryColor;
  ctx.fillRect(0, 0, w, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 13px monospace';
  ctx.fillText(seat.roomCode, 10, 16);

  // Animated code / chart lines
  const activeLines = status === 'running' ? 6 : 4;
  for (let i = 0; i < activeLines; i += 1) {
    const wave =
      status === 'running'
        ? 0.45 + 0.45 * Math.abs(Math.sin(tick * 2.4 + i * 1.1))
        : 0.35 + (i % 3) * 0.18;
    ctx.fillStyle =
      status === 'running'
        ? i % 2 === 0
          ? '#38BDF8'
          : '#A78BFA'
        : status === 'completed'
          ? '#34D399'
          : '#64748B';
    ctx.fillRect(14, 36 + i * 14, Math.round((w - 28) * wave), 7);
  }

  // Progress bar at bottom
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(14, h - 22, w - 28, 10);
  ctx.fillStyle =
    status === 'completed'
      ? '#10B981'
      : status === 'error'
        ? '#F43F5E'
        : '#38BDF8';
  ctx.fillRect(
    14,
    h - 22,
    Math.round(((w - 28) * Math.min(100, Math.max(8, progressPct))) / 100),
    10
  );
}

interface AgentRig3D {
  role: DispatchAgentRole;
  group: THREE.Group;
  avatarGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  monitorCanvas: HTMLCanvasElement;
  monitorTexture: THREE.CanvasTexture;
  monitorMat: THREE.MeshStandardMaterial;
  ringMesh: THREE.Mesh;
  anchorPos: THREE.Vector3;
  deskPos: THREE.Vector3;
}

function buildVoxelCharacter(layout: DeskLayout3D): {
  avatarGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
} {
  const seat = OFFICE_ROSTER[layout.role];
  const avatarGroup = new THREE.Group();

  const outfitMat = new THREE.MeshStandardMaterial({
    color: seat.outfitColor,
    roughness: 0.65,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: layout.skinColor,
    roughness: 0.75,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: seat.hairColor,
    roughness: 0.8,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: '#1E293B',
    roughness: 0.85,
  });

  // Legs (seated)
  const legGeo = new THREE.BoxGeometry(0.18, 0.32, 0.24);
  const lLeg = new THREE.Mesh(legGeo, pantsMat);
  lLeg.position.set(-0.12, 0.34, 0.14);
  lLeg.castShadow = true;
  const rLeg = new THREE.Mesh(legGeo, pantsMat);
  rLeg.position.set(0.12, 0.34, 0.14);
  rLeg.castShadow = true;
  avatarGroup.add(lLeg, rLeg);

  // Torso (voxel block)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.52, 0.28), outfitMat);
  torso.position.set(0, 0.74, 0);
  torso.castShadow = true;
  avatarGroup.add(torso);

  // White collar accent
  const collar = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.08, 0.3),
    new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.6 })
  );
  collar.position.set(0, 0.97, 0.01);
  avatarGroup.add(collar);

  // Arms (pivoted near shoulders for typing / waving animations)
  const armGeo = new THREE.BoxGeometry(0.14, 0.42, 0.14);
  armGeo.translate(0, -0.16, 0);
  const leftArm = new THREE.Mesh(armGeo, outfitMat);
  leftArm.position.set(-0.32, 0.94, 0.02);
  leftArm.rotation.x = -0.85;
  leftArm.castShadow = true;

  const rightArm = new THREE.Mesh(armGeo, outfitMat);
  rightArm.position.set(0.32, 0.94, 0.02);
  rightArm.rotation.x = -0.85;
  rightArm.castShadow = true;
  avatarGroup.add(leftArm, rightArm);

  // Head group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.24, 0);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.44, 0.44), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  // Voxel Hair Cap
  const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.16, 0.48), hairMat);
  hairTop.position.set(0, 0.2, -0.01);
  hairTop.castShadow = true;
  const hairBack = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.36, 0.14), hairMat);
  hairBack.position.set(0, 0.04, -0.2);
  headGroup.add(hairTop, hairBack);

  // Eyes (front +Z faces desk monitor)
  const eyeMat = new THREE.MeshBasicMaterial({ color: '#0F172A' });
  const lEye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), eyeMat);
  lEye.position.set(-0.1, 0.02, 0.22);
  const rEye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), eyeMat);
  rEye.position.set(0.1, 0.02, 0.22);
  headGroup.add(lEye, rEye);

  // Role Accessories (Glasses / Headset / Studio Cap)
  if (layout.accessory === 'glasses') {
    const frameMat = new THREE.MeshStandardMaterial({ color: '#0F172A', roughness: 0.3 });
    const lLens = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.04), frameMat);
    lLens.position.set(-0.1, 0.02, 0.23);
    const rLens = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.04), frameMat);
    rLens.position.set(0.1, 0.02, 0.23);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.04), frameMat);
    bridge.position.set(0, 0.03, 0.23);
    headGroup.add(lLens, rLens, bridge);
  } else if (layout.accessory === 'headset') {
    const hsMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.4, roughness: 0.4 });
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.06, 0.1), hsMat);
    band.position.set(0, 0.28, 0);
    const lCup = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.16), hsMat);
    lCup.position.set(-0.26, 0.02, 0);
    const rCup = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.16), hsMat);
    rCup.position.set(0.26, 0.02, 0);
    headGroup.add(band, lCup, rCup);
  } else if (layout.accessory === 'cap') {
    const capMat = new THREE.MeshStandardMaterial({ color: seat.primaryColor, roughness: 0.55 });
    const dome = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.5), capMat);
    dome.position.set(0, 0.26, 0);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.24), capMat);
    brim.position.set(0, 0.19, 0.3);
    headGroup.add(dome, brim);
  }

  avatarGroup.add(headGroup);
  return { avatarGroup, headGroup, leftArm, rightArm };
}

export function VirtualOffice3DView({
  agents,
  activeHandoffs,
  selectedRole,
  onSelectRole,
  onFocusComposer,
  activityFeed = [],
}: VirtualOffice3DViewProps) {
  const hub=useContext(Hub), current=useRef(hub);current.current=hub;const room=hub?.room??1; const mountRef = useRef<HTMLDivElement | null>(null);
  const agentsRef = useRef(agents);
  const handoffsRef = useRef(activeHandoffs);
  const selectedRoleRef = useRef(selectedRole);
  const labelElsRef = useRef<Partial<Record<DispatchAgentRole, HTMLButtonElement | null>>>({});
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const focusTargetRef = useRef<THREE.Vector3 | null>(null);
  const lightsRef = useRef<{
    ambient: THREE.AmbientLight;
    sun: THREE.DirectionalLight;
    hemi: THREE.HemisphereLight;
    scene: THREE.Scene;
  } | null>(null);

  const [isNight, setIsNight] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [showActivity, setShowActivity] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    agentsRef.current = agents;
  }, [agents]);

  useEffect(() => {
    handoffsRef.current = activeHandoffs;
  }, [activeHandoffs]);

  useEffect(() => {
    selectedRoleRef.current = selectedRole;
    const layout = DESK_LAYOUT_3D.find((d) => d.role === selectedRole);
    if (layout && (!current.current||current.current.room===1)) {
      focusTargetRef.current = new THREE.Vector3(layout.x, 0.85, layout.z);
    }
  }, [selectedRole]);

  useEffect(()=>{const dest=wings.find(w=>w.id===room);focusTargetRef.current=new THREE.Vector3(dest?.x??0,.65,dest?.z??.4)},[room]);
  // Day / Night smooth lighting switch
  useEffect(() => {
    const l = lightsRef.current;
    if (!l) return;
    if (isNight) {
      l.scene.background = new THREE.Color('#0B132B');
      l.ambient.intensity = 0.45;
      l.sun.intensity = 0.55;
      l.sun.color.set('#93C5FD');
      l.hemi.intensity = 0.35;
    } else {
      l.scene.background = new THREE.Color('#EDF2F7');
      l.ambient.intensity = 0.88;
      l.sun.intensity = 1.15;
      l.sun.color.set('#FFFBEB');
      l.hemi.intensity = 0.68;
    }
  }, [isNight]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglError('Trình duyệt hiện chưa bật WebGL cho chế độ 3D — hãy chuyển sang nút 2D ở góc trên.');
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 900, container.clientHeight || 520);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#EDF2F7');

    const camera = new THREE.PerspectiveCamera(
      36,
      (container.clientWidth || 900) / Math.max(1, container.clientHeight || 520),
      0.1,
      120
    );
    camera.position.set(10.5, 11.2, 13.8);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 7;
    controls.maxDistance = current.current?60:26;
    controls.maxPolarAngle = Math.PI / 2.25;
    controls.minPolarAngle = 0.32;
    controls.target.set(0, 0.5, 0.4);
    controlsRef.current = controls;

    // Lighting
    const ambient = new THREE.AmbientLight('#FFFFFF', 0.88);
    const hemi = new THREE.HemisphereLight('#F8FAFC', '#CBD5E1', 0.68);
    const sun = new THREE.DirectionalLight('#FFFBEB', 1.15);
    sun.position.set(11, 18, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 45;
    sun.shadow.camera.left = -13;
    sun.shadow.camera.right = 13;
    sun.shadow.camera.top = 13;
    sun.shadow.camera.bottom = -13;
    sun.shadow.bias = -0.0005;
    scene.add(ambient, hemi, sun);
    lightsRef.current = { ambient, sun, hemi, scene };

    // ==================== ARCHITECTURAL 3D OFFICE ROOM ====================
    // Main Light Tiled Floor
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(18.6, 0.35, 13.8),
      new THREE.MeshStandardMaterial({ color: '#F5F7FA', roughness: 0.85 })
    );
    floor.position.set(0, -0.18, 0.2);
    floor.receiveShadow = true;
    scene.add(floor);

    const floorGrid = new THREE.GridHelper(18, 24, '#DCE4EE', '#E8EEF5');
    floorGrid.position.set(0, 0.005, 0.2);
    scene.add(floorGrid);

    // Signature Royal Navy Left Accent Wall (like ClawExperts blue wall!)
    const leftWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.35, 5.2, 13.8),
      new THREE.MeshStandardMaterial({ color: '#0B2559', roughness: 0.7 })
    );
    leftWall.position.set(-9.15, 2.4, 0.2);
    leftWall.receiveShadow = true;
    scene.add(leftWall);

    // AssignMart 3D Wall Sign on Left Navy Wall
    const leftSignTex = makeWallSignTexture(
      'AssignMart',
      'ACADEMIC AI OFFICE',
      '#FFFFFF',
      '#0B2559'
    );
    const leftSign = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 1.05),
      new THREE.MeshBasicMaterial({ map: leftSignTex })
    );
    leftSign.position.set(-8.95, 3.65, -2.2);
    leftSign.rotation.y = Math.PI / 2;
    scene.add(leftSign);

    // Trophy & Award Cabinet along Left Wall
    const cabinet = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.85, 2.5),
      new THREE.MeshStandardMaterial({ color: '#D6C7B2', roughness: 0.75 })
    );
    cabinet.position.set(-8.4, 0.92, 2.1);
    cabinet.castShadow = true;
    cabinet.receiveShadow = true;
    scene.add(cabinet);
    const trophyMat = new THREE.MeshStandardMaterial({
      color: '#F59E0B',
      metalness: 0.7,
      roughness: 0.25,
    });
    for (let i = 0; i < 4; i += 1) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.07, 0.34, 8), trophyMat);
      cup.position.set(-8.35, 2.02, 1.2 + i * 0.6);
      cup.castShadow = true;
      scene.add(cup);
    }

    // Back Sunlit Glass / Blue Studio Wall + Second-Floor Wooden Mezzanine Blinds
    const backWallLower = new THREE.Mesh(
      new THREE.BoxGeometry(18.6, 3.3, 0.3),
      new THREE.MeshStandardMaterial({ color: '#DCE9F8', roughness: 0.55 })
    );
    backWallLower.position.set(0, 1.65, -6.55);
    backWallLower.receiveShadow = true;
    scene.add(backWallLower);

    // Mezzanine upper wooden blinds band
    const mezzanineBand = new THREE.Mesh(
      new THREE.BoxGeometry(18.6, 2.0, 0.35),
      new THREE.MeshStandardMaterial({ color: '#B08968', roughness: 0.8 })
    );
    mezzanineBand.position.set(0, 4.3, -6.55);
    scene.add(mezzanineBand);

    // Balcony railing bar
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(18.6, 0.14, 0.14),
      new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.4, roughness: 0.4 })
    );
    rail.position.set(0, 3.35, -6.28);
    scene.add(rail);

    // Center Top Brand Banner above Back Wall
    const centerBannerTex = makeWallSignTexture(
      'AssignMart 3D',
      '10 PHÒNG BAN HỌC THUẬT ĐA TÁC TỬ',
      '#0B2559',
      '#FFFFFF'
    );
    const centerBanner = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 1.25),
      new THREE.MeshBasicMaterial({ map: centerBannerTex })
    );
    centerBanner.position.set(0, 4.35, -6.32);
    scene.add(centerBanner);

    // Colorful Hanging Pennant Bunting Flags across Back Wall
    const flagColors = ['#F43F5E', '#F59E0B', '#10B981', '#3B82F6', '#8B5CF6', '#EC4899'];
    for (let i = 0; i < 16; i += 1) {
      const fx = -7.6 + i * 1.02;
      const sag = Math.sin((i / 15) * Math.PI) * 0.45;
      const flag = new THREE.Mesh(
        new THREE.ConeGeometry(0.18, 0.36, 3),
        new THREE.MeshStandardMaterial({ color: flagColors[i % flagColors.length], roughness: 0.6 })
      );
      flag.rotation.x = Math.PI;
      flag.position.set(fx, 3.15 - sag, -6.25);
      scene.add(flag);
    }

    // Back Obsidian Bookshelf Rack
    const shelf = new THREE.Mesh(
      new THREE.BoxGeometry(12.2, 0.9, 0.55),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.7 })
    );
    shelf.position.set(0, 0.45, -6.05);
    shelf.receiveShadow = true;
    scene.add(shelf);
    for (let i = 0; i < 22; i += 1) {
      const bk = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.35 + (i % 3) * 0.08, 0.32),
        new THREE.MeshStandardMaterial({
          color: ['#7C3AED', '#2563EB', '#0D9488', '#F59E0B', '#EC4899'][i % 5],
          roughness: 0.65,
        })
      );
      bk.position.set(-5.4 + i * 0.51, 1.08, -6.05);
      bk.castShadow = true;
      scene.add(bk);
    }

    // Potted Corner Plants
    const addPlant = (px: number, pz: number) => {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.22, 0.5, 10),
        new THREE.MeshStandardMaterial({ color: '#EA580C', roughness: 0.8 })
      );
      pot.position.set(px, 0.25, pz);
      pot.castShadow = true;
      const bush = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.45, 0),
        new THREE.MeshStandardMaterial({ color: '#16A34A', roughness: 0.75 })
      );
      bush.position.set(px, 0.78, pz);
      bush.castShadow = true;
      scene.add(pot, bush);
    };
    addPlant(8.2, -5.5);
    addPlant(8.2, 5.6);
    addPlant(-8.2, 5.6);

    // ==================== 10 VOXEL WORKSTATIONS & STAFF ====================
    const rigs: AgentRig3D[] = [];
    const clickableMeshes: THREE.Object3D[] = [];

    for (const layout of DESK_LAYOUT_3D) {
      const seat = OFFICE_ROSTER[layout.role];
      const group = new THREE.Group();
      group.position.set(layout.x, 0, layout.z);
      group.rotation.y = layout.rotY;
      group.userData.role = layout.role;

      // Pastel Department Floor Mat
      const rug = new THREE.Mesh(
        new THREE.BoxGeometry(2.9, 0.03, 2.5),
        new THREE.MeshStandardMaterial({ color: layout.rugColor, roughness: 0.9 })
      );
      rug.position.set(0, 0.015, 0.05);
      rug.receiveShadow = true;
      group.add(rug);

      // Selection / Active Pulsing Floor Ring
      const ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(1.15, 1.32, 32),
        new THREE.MeshBasicMaterial({
          color: seat.primaryColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.0,
        })
      );
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.set(0, 0.04, 0.05);
      group.add(ringMesh);

      // Desk Top & Legs
      const deskTop = new THREE.Mesh(
        new THREE.BoxGeometry(2.05, 0.1, 0.92),
        new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.45 })
      );
      deskTop.position.set(0, 0.78, 0.56);
      deskTop.castShadow = true;
      deskTop.receiveShadow = true;
      deskTop.userData.role = layout.role;
      clickableMeshes.push(deskTop);
      group.add(deskTop);

      const legMat = new THREE.MeshStandardMaterial({ color: '#94A3B8', metalness: 0.3, roughness: 0.5 });
      for (const lx of [-0.9, 0.9]) {
        for (const lz of [0.22, 0.9]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.76, 0.08), legMat);
          leg.position.set(lx, 0.38, lz);
          leg.castShadow = true;
          group.add(leg);
        }
      }

      // Translucent Pastel Acrylic Desk Divider (signature ClawExperts detail!)
      const divider = new THREE.Mesh(
        new THREE.BoxGeometry(2.05, 0.52, 0.05),
        new THREE.MeshStandardMaterial({
          color: layout.dividerColor,
          transparent: true,
          opacity: 0.45,
          roughness: 0.2,
        })
      );
      divider.position.set(0, 1.08, 1.01);
      group.add(divider);

      // Angled LCD Monitor with Live CanvasTexture Screen
      const monitorCanvas = document.createElement('canvas');
      monitorCanvas.width = 256;
      monitorCanvas.height = 144;
      drawMonitorCanvas(monitorCanvas, layout.role, 'idle', 0, 0);
      const monitorTexture = new THREE.CanvasTexture(monitorCanvas);
      monitorTexture.colorSpace = THREE.SRGBColorSpace;

      const monitorBody = new THREE.Mesh(
        new THREE.BoxGeometry(0.92, 0.56, 0.06),
        new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.4 })
      );
      monitorBody.position.set(0, 1.18, 0.76);
      monitorBody.castShadow = true;
      group.add(monitorBody);

      const monitorMat = new THREE.MeshStandardMaterial({
        map: monitorTexture,
        emissive: new THREE.Color('#1E293B'),
        emissiveIntensity: 0.35,
        roughness: 0.3,
      });
      const monitorScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.48), monitorMat);
      monitorScreen.position.set(0, 1.18, 0.725);
      monitorScreen.rotation.y = Math.PI; // faces character; also add subtle back glow strip
      group.add(monitorScreen);

      // Front-facing mini screen preview so viewer looking from front also sees live activity!
      const rearScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.48), monitorMat);
      rearScreen.position.set(0, 1.18, 0.795);
      group.add(rearScreen);

      const stand = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.16, 0.12),
        new THREE.MeshStandardMaterial({ color: '#334155' })
      );
      stand.position.set(0, 0.86, 0.76);
      group.add(stand);

      // Keyboard on Desk
      const kb = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.03, 0.2),
        new THREE.MeshStandardMaterial({ color: '#334155' })
      );
      kb.position.set(0, 0.84, 0.4);
      group.add(kb);

      // Swivel Office Chair
      const chairMat = new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.65 });
      const seatMesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.54), chairMat);
      seatMesh.position.set(0, 0.46, -0.34);
      const backMesh = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.1), chairMat);
      backMesh.position.set(0, 0.82, -0.58);
      const postMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 0.44, 8),
        new THREE.MeshStandardMaterial({ color: '#475569' })
      );
      postMesh.position.set(0, 0.22, -0.34);
      group.add(seatMesh, backMesh, postMesh);

      // Voxel 3D Staff Avatar
      const { avatarGroup, headGroup, leftArm, rightArm } = buildVoxelCharacter(layout);
      avatarGroup.position.set(0, 0.14, -0.22);
      avatarGroup.traverse((obj) => {
        obj.userData.role = layout.role;
        if ((obj as THREE.Mesh).isMesh) clickableMeshes.push(obj);
      });
      group.add(avatarGroup);

      scene.add(group);
      rigs.push({
        role: layout.role,
        group,
        avatarGroup,
        headGroup,
        leftArm,
        rightArm,
        monitorCanvas,
        monitorTexture,
        monitorMat,
        ringMesh,
        anchorPos: new THREE.Vector3(layout.x, 2.25, layout.z - 0.15),
        deskPos: new THREE.Vector3(layout.x, 1.3, layout.z + 0.3),
      });
    }

    const extra:Array<(t:number)=>void>=[];
    if(current.current){
      const extension=floor.clone();extension.position.x=18.6;scene.add(extension);
      for(const wall of [backWallLower,mezzanineBand,rail]){const addition=wall.clone();addition.position.x=18.6;scene.add(addition)} const grid=floorGrid.clone();grid.position.x=18;scene.add(grid);
      for(const x of [-6,6]){
        const spare=rigs[8].group.clone();spare.position.set(x,0,4.3);
        spare.children.at(-1)?.removeFromParent();
        spare.traverse(o=>{if(o instanceof THREE.Mesh&&o.material.map)o.material=new THREE.MeshStandardMaterial({color:0x334155})});scene.add(spare)
      }
      for(const {x,z,id} of wings){
        const badge=new THREE.Mesh(new THREE.PlaneGeometry(5.7,1),new THREE.MeshBasicMaterial({map:makeWallSignTexture(rooms[id].name,crew[id].join('    /    '),'#17375b','#ffffff'),side:THREE.DoubleSide}));badge.position.set(x,2.1,z-1.37);scene.add(badge)
        const wall=new THREE.Mesh(new THREE.BoxGeometry(7.45,1.8,.07),new THREE.MeshStandardMaterial({color:rooms[id].color,transparent:true,opacity:.25}));wall.position.set(x,.9,z-1.45);scene.add(wall)
        for(const j of [0,1]){
          const template=rigs[(id+j)%8];const desk=template.group.clone();desk.position.set(x+(j?1.8:-1.8),0,z);desk.children.at(-1)?.removeFromParent();
          const actor=buildVoxelCharacter(DESK_LAYOUT_3D[(id+j)%8]);actor.avatarGroup.position.set(0,.14,-.22);desk.add(actor.avatarGroup);scene.add(desk);
          desk.traverse(o=>{if(o instanceof THREE.Mesh){o.userData={wing:id};clickableMeshes.push(o);if(o.material.map)o.material=new THREE.MeshBasicMaterial({map:makeWallSignTexture(crew[id][j],'AssignMart','#153755','#ffffff')})}})
          let since=0,last='';extra.push(t=>{const status=current.current?.tasks[id][j]||'idle';if(status!==last){since=t;last=status}const p=pose(status,t-since);actor.headGroup.rotation.set(p.nod,p.turn,0);actor.rightArm.rotation.x=-.6+p.typing;actor.leftArm.rotation.x=-.6-p.typing;actor.rightArm.rotation.z=p.lift})
        }
      }
    }
    // Animated 3D Glowing Packet Cubes for Live Wave Handoffs
    const packetGroup = new THREE.Group();
    const packetPool: THREE.Mesh[] = [];
    for (let i = 0; i < 6; i += 1) {
      const cube = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.22, 0.34),
        new THREE.MeshStandardMaterial({
          color: '#F59E0B',
          emissive: '#F59E0B',
          emissiveIntensity: 0.75,
          roughness: 0.25,
        })
      );
      cube.visible = false;
      cube.castShadow = true;
      packetGroup.add(cube);
      packetPool.push(cube);
    }
    scene.add(packetGroup);

    // Click Raycasting onto 3D Avatars / Desks
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore orbit drag
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshes, false);
      if (hits.length > 0) {
        const wing=hits[0].object.userData.wing;if(wing!==undefined){current.current?.select(wing);return}current.current?.select(1);const hitRole = hits[0].object.userData.role as DispatchAgentRole | undefined;
        if (hitRole) onSelectRole(hitRole);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for crisp layout
    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(320, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(container);

    // Main 60fps Animation Loop
    const clock = new THREE.Clock();
    const projVec = new THREE.Vector3();
    let lastTextureRefresh = 0;
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      extra.forEach(fn=>fn(t));const curAgents = agentsRef.current;
      const curSelected = selectedRoleRef.current;

      // Smoothly ease OrbitControls target when selecting an employee
      if (focusTargetRef.current) {
        camera.position.addScaledVector(focusTargetRef.current.clone().sub(controls.target),.08);controls.target.lerp(focusTargetRef.current, 0.08);
        if (controls.target.distanceTo(focusTargetRef.current) < 0.04) {
          focusTargetRef.current = null;
        }
      }
      controls.update();

      const refreshScreens = t - lastTextureRefresh > 0.35;
      if (refreshScreens) lastTextureRefresh = t;

      const cw = container.clientWidth || 900;
      const ch = container.clientHeight || 520;

      for (let i = 0; i < rigs.length; i += 1) {
        const rig = rigs[i];
        const st = curAgents[rig.role];
        const status = st?.status || 'idle';
        const isSelected = curSelected === rig.role;

        // Character posture & motion
        if (status === 'running') {
          rig.avatarGroup.position.y = 0.14 + Math.sin(t * 7 + i) * 0.025;
          rig.leftArm.rotation.x = -0.95 + Math.sin(t * 14 + i) * 0.22;
          rig.rightArm.rotation.x = -0.95 + Math.cos(t * 14 + i) * 0.22;
          rig.headGroup.rotation.y = Math.sin(t * 2.5 + i) * 0.12;
          rig.headGroup.rotation.x = 0.08;
          rig.monitorMat.emissive.set('#0EA5E9');
          rig.monitorMat.emissiveIntensity = 0.65 + Math.sin(t * 5) * 0.15;
        } else if (status === 'completed') {
          rig.avatarGroup.position.y = 0.14 + Math.sin(t * 3 + i) * 0.015;
          rig.leftArm.rotation.x = -2.2 + Math.sin(t * 5 + i) * 0.25;
          rig.rightArm.rotation.x = -2.2 - Math.sin(t * 5 + i) * 0.25;
          rig.headGroup.rotation.y = Math.sin(t * 1.4 + i) * 0.18;
          rig.headGroup.rotation.x = -0.05;
          rig.monitorMat.emissive.set('#10B981');
          rig.monitorMat.emissiveIntensity = 0.45;
        } else if (status === 'waiting_user') {
          rig.avatarGroup.position.y = 0.14;
          rig.leftArm.rotation.x = -0.8;
          rig.rightArm.rotation.x = -2.55 + Math.sin(t * 6) * 0.15;
          rig.headGroup.rotation.y = Math.sin(t * 2) * 0.22;
          rig.monitorMat.emissive.set('#F59E0B');
          rig.monitorMat.emissiveIntensity = 0.55;
        } else {
          rig.avatarGroup.position.y = 0.14 + Math.sin(t * 1.8 + i * 0.7) * 0.012;
          rig.leftArm.rotation.x = -0.85;
          rig.rightArm.rotation.x = -0.85;
          rig.headGroup.rotation.y = Math.sin(t * 0.7 + i * 1.3) * 0.18;
          rig.headGroup.rotation.x = 0;
          rig.monitorMat.emissive.set('#334155');
          rig.monitorMat.emissiveIntensity = status === 'skipped' ? 0.1 : 0.25;
        }

        // Floor status/selection ring
        const ringMat = rig.ringMesh.material as THREE.MeshBasicMaterial;
        if (isSelected) {
          ringMat.opacity = 0.75;
          const sc = 1 + Math.sin(t * 4) * 0.04;
          rig.ringMesh.scale.set(sc, sc, 1);
        } else if (status === 'running') {
          ringMat.opacity = 0.45 + Math.sin(t * 6 + i) * 0.25;
          const sc = 1 + Math.sin(t * 5 + i) * 0.06;
          rig.ringMesh.scale.set(sc, sc, 1);
        } else {
          ringMat.opacity = 0;
        }

        if (refreshScreens) {
          drawMonitorCanvas(rig.monitorCanvas, rig.role, status, st?.progressPct || 0, t);
          rig.monitorTexture.needsUpdate = true;
        }

        // Project 3D nameplate anchor to screen pixel coordinates
        const pillEl = labelElsRef.current[rig.role];
        if (pillEl) {
          projVec.copy(rig.anchorPos).project(camera);
          if (projVec.z < 1) {
            const sx = (projVec.x * 0.5 + 0.5) * cw;
            const sy = (-projVec.y * 0.5 + 0.5) * ch;
            pillEl.style.transform = `translate(-50%, -100%) translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
            pillEl.style.opacity = status === 'skipped' && !isSelected ? '0.68' : '1';
          } else {
            pillEl.style.opacity = '0';
          }
        }
      }

      // Animate 3D glowing work packets traveling between desks during Wave handoffs
      const activeHo = handoffsRef.current;
      for (let i = 0; i < packetPool.length; i += 1) {
        const cube = packetPool[i];
        const ho = activeHo[i];
        if (!ho) {
          cube.visible = false;
          continue;
        }
        const fromRig = rigs.find((r) => r.role === ho.fromRole);
        const toRig = rigs.find((r) => r.role === ho.toRole);
        if (!fromRig || !toRig) {
          cube.visible = false;
          continue;
        }
        cube.visible = true;
        const frac = (t * 0.7 + i * 0.23) % 1;
        cube.position.lerpVectors(fromRig.deskPos, toRig.deskPos, frac);
        cube.position.y += Math.sin(frac * Math.PI) * 1.65;
        cube.rotation.y = t * 3;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
    };
  }, [onSelectRole]);

  const adjustZoom = (delta: number) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const dir = new THREE.Vector3().subVectors(cam.position, ctrl.target);
    const nextDist = Math.max(7, Math.min(26, dir.length() + delta));
    dir.setLength(nextDist);
    cam.position.copy(ctrl.target).add(dir);
    setZoomPct(Math.round((16 / nextDist) * 100));
  };

  const resetCamera = () => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    focusTargetRef.current = null;
    cam.position.set(10.5, 11.2, 13.8);
    ctrl.target.set(0, 0.5, 0.4);
    ctrl.update();
    setZoomPct(100);
  };

  const workingCount = useMemo(
    () => OFFICE_ROLES_ORDERED.filter((r) => agents[r]?.status === 'running').length,
    [agents]
  );

  return (
<>    <div
      className={`relative bg-[#EDF2F7] border border-zinc-200/90 rounded-2xl overflow-hidden shadow-sm select-none ${
        isExpanded ? 'fixed inset-4 z-40 h-[calc(100vh-2rem)]' : 'h-[530px]'
      }`}
    >
      {hub&&<button className="absolute bottom-4 left-4 z-20 rounded-full bg-white px-3 py-2 text-xs font-bold shadow" onClick={()=>{const cam=cameraRef.current,c=controlsRef.current;if(!cam||!c)return;focusTargetRef.current=null;c.target.set(9,.5,0);cam.position.set(11,32,26);c.update()}}>Toàn cảnh</button>}
      {/* Left Vertical Staff Avatar Rail (ClawExperts style!) */}
      <div className="absolute left-2.5 top-14 bottom-16 z-20 flex flex-col gap-1.5 overflow-y-auto py-1 px-1 bg-white/85 backdrop-blur-md rounded-2xl border border-zinc-200/80 shadow-md">
        {OFFICE_ROLES_ORDERED.map((role) => {
          const seat = OFFICE_ROSTER[role];
          const st = agents[role];
          const active = selectedRole === role;
          return (
            <button
              key={role}
              type="button"
              title={`${seat.displayName} · ${seat.shortTitle} (${st.status})`}
              onClick={() => onSelectRole(role)}
              className={`relative w-9 h-9 rounded-xl flex items-center justify-center text-[10px] font-extrabold text-white transition-transform hover:scale-105 ${
                active ? 'ring-2 ring-[#0B2559] ring-offset-1 scale-105' : ''
              }`}
              style={{
                backgroundColor: seat.primaryColor,
                opacity: st.status === 'skipped' ? 0.45 : 1,
              }}
            >
              {seat.roomCode.slice(0, 2)}
              <span
                className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white"
                style={{ backgroundColor: STATUS_DOT[st.status] }}
              />
            </button>
          );
        })}
      </div>

      {/* Top-Left Floating Activity & Office Status Pills */}
      <div className="absolute top-3 left-3 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setShowActivity((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/95 hover:bg-white border border-zinc-200 shadow-sm text-xs font-bold text-slate-800"
        >
          <Activity className="w-3.5 h-3.5 text-[#12489B]" />
          <span>Hoạt động</span>
          {activityFeed.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-blue-100 text-[#12489B] text-[10px]">
              {activityFeed.length}
            </span>
          )}
        </button>

        <div className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/90 border border-zinc-200 shadow-xs text-[11px] font-semibold text-slate-700">
          <span
            className={`w-2 h-2 rounded-full ${
              workingCount > 0 ? 'bg-blue-600 animate-pulse' : 'bg-emerald-500'
            }`}
          />
          <span>
            10 chuyên môn · {workingCount} đang làm việc
          </span>
        </div>
      </div>

      {/* Top-Right Fullscreen Expand Button */}
      <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setIsExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-900/90 hover:bg-slate-900 text-white text-xs font-bold shadow-sm"
        >
          {isExpanded ? <X className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          <span>{isExpanded ? 'Thu gọn 3D' : 'Phóng to 3D'}</span>
        </button>
      </div>

      {/* Activity Feed Drawer Overlay */}
      {showActivity && (
        <div className="absolute top-14 left-16 z-30 w-80 max-h-80 bg-white/95 backdrop-blur-md border border-zinc-200 rounded-2xl shadow-xl p-3 flex flex-col">
          <div className="flex items-center justify-between pb-2 border-b border-zinc-100">
            <span className="text-xs font-bold text-[#0B2559]">
              Nhật ký hoạt động toàn văn phòng
            </span>
            <button
              type="button"
              onClick={() => setShowActivity(false)}
              className="text-zinc-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="mt-2 space-y-1.5 overflow-y-auto text-[11px]">
            {activityFeed.length === 0 ? (
              <p className="text-zinc-400 py-6 text-center">
                Chưa có hoạt động mới. Hãy giao đề bài cho Trưởng phòng.
              </p>
            ) : (
              activityFeed.slice(-25).reverse().map((ev) => (
                <div
                  key={ev.id}
                  onClick={() => onSelectRole(ev.role)}
                  className="p-2 rounded-xl bg-slate-50 hover:bg-blue-50 cursor-pointer border border-zinc-100"
                >
                  <div className="flex items-center justify-between gap-1 font-bold text-slate-800">
                    <span>{OFFICE_ROSTER[ev.role].shortTitle}</span>
                    <span className="text-[10px] font-normal text-zinc-400">{ev.time}</span>
                  </div>
                  <div className="text-slate-600 line-clamp-2">{ev.text}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Three.js WebGL Canvas Mount */}
      {webglError ? (
        <div className="w-full h-full flex items-center justify-center p-8 text-center text-xs text-slate-600">
          {webglError}
        </div>
      ) : (
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      )}

      {/* Projected 3D-to-2D Floating Crisp HTML Nameplates */}
      {!webglError && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {OFFICE_ROLES_ORDERED.map((role) => {
            const seat = OFFICE_ROSTER[role];
            const st = agents[role];
            const isSelected = selectedRole === role;
            return (
              <button
                key={role}
                ref={(el) => {
                  labelElsRef.current[role] = el;
                }}
                type="button"
                data-office-3d-role={role}
                onClick={() => onSelectRole(role)}
                className={`pointer-events-auto absolute top-0 left-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/95 hover:bg-white shadow-md border text-[11px] font-bold whitespace-nowrap transition-colors ${
                  isSelected
                    ? 'border-[#12489B] text-[#0B2559] ring-2 ring-blue-300/70'
                    : 'border-zinc-200/90 text-slate-800'
                }`}
              >
                {st.status === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      st.status === 'running' ? 'animate-pulse' : ''
                    }`}
                    style={{ backgroundColor: STATUS_DOT[st.status] }}
                  />
                )}
                <span>{seat.shortTitle}</span>
                {st.status === 'running' && (
                  <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[9.5px] font-mono">
                    {st.progressPct}%
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Bottom-Left Floating Zoom + Day/Night Controls (ClawExperts style!) */}
      <div className="absolute bottom-3 left-3 z-20 flex items-center gap-1.5 bg-white/95 backdrop-blur-md border border-zinc-200 rounded-full px-2 py-1 shadow-md text-xs font-bold text-slate-700">
        <button
          type="button"
          aria-label="Thu nhỏ"
          onClick={() => adjustZoom(2.2)}
          className="p-1 rounded-full hover:bg-slate-100"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="font-mono text-[11px] w-10 text-center">{zoomPct}%</span>
        <button
          type="button"
          aria-label="Phóng to"
          onClick={() => adjustZoom(-2.2)}
          className="p-1 rounded-full hover:bg-slate-100"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Đặt lại góc nhìn"
          onClick={resetCamera}
          className="p-1 rounded-full hover:bg-slate-100"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <div className="h-4 w-px bg-zinc-200 mx-0.5" />

        <button
          type="button"
          onClick={() => setIsNight(false)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
            !isNight ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Sun className="w-3 h-3" /> Day
        </button>
        <button
          type="button"
          onClick={() => setIsNight(true)}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
            isNight ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Moon className="w-3 h-3" /> Night
        </button>
      </div>

      {/* Bottom-Right Floating Assign Work CTA (ClawExperts style!) */}
      {onFocusComposer && (
        <button
          type="button"
          onClick={onFocusComposer}
          className="absolute bottom-3 right-3 z-20 btn-press inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-[#0B2559] text-white text-xs font-bold shadow-lg"
        >
          <MessageSquarePlus className="w-3.5 h-3.5" />
          <span>Giao việc cho đội ngũ</span>
        </button>
      )}
    </div>{hub?.panel}</>
  );
}
