/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useState, useRef } from 'react';
import { em } from '@lib/engine/engine_manager';
import { screenManager } from '@lib/screen/screen_manager';
import { Screen } from '@lib/screen/screen';
import { gfx3Manager } from '@lib/gfx3/gfx3_manager';
import { gfx3MeshRenderer } from '@lib/gfx3_mesh/gfx3_mesh_renderer';
import { gfx3PostRenderer, PostParam } from '@lib/gfx3_post/gfx3_post_renderer';
import { gfx3JoltManager, JOLT_LAYER_MOVING, JOLT_LAYER_NON_MOVING, Gfx3Jolt } from '@lib/gfx3_jolt/gfx3_jolt_manager';
import { Gfx3Camera } from '@lib/gfx3_camera/gfx3_camera';
import { Gfx3Mesh } from '@lib/gfx3_mesh/gfx3_mesh';
import { Quaternion } from '@lib/core/quaternion';
import { UT } from '@lib/core/utils';
import { Gfx3Drawable, Gfx3MeshEffect } from '@lib/gfx3/gfx3_drawable';
import { inputManager } from '@lib/input/input_manager';
import { motion, AnimatePresence } from 'framer-motion';

// --- PRIMITIVE HELPERS ---

function createBoxMesh(width: number, height: number, depth: number, color: [number, number, number]): Gfx3Mesh {
  const mesh = new Gfx3Mesh();
  mesh.setTag(0, 0, Gfx3MeshEffect.PIXELATION); // Enable pixelation for this mesh

  const w = width / 2;
  const h = height / 2;
  const d = depth / 2;

  const coords = [
    // Front
    -w, -h,  d,  w, -h,  d,  w,  h,  d,
    -w, -h,  d,  w,  h,  d, -w,  h,  d,
    // Back
     w, -h, -d, -w, -h, -d, -w,  h, -d,
     w, -h, -d, -w,  h, -d,  w,  h, -d,
    // Left
    -w, -h, -d, -w, -h,  d, -w,  h,  d,
    -w, -h, -d, -w,  h,  d, -w,  h, -d,
    // Right
     w, -h,  d,  w, -h, -d,  w,  h, -d,
     w, -h,  d,  w,  h, -d,  w,  h,  d,
    // Top
    -w,  h,  d,  w,  h,  d,  w,  h, -d,
    -w,  h,  d,  w,  h, -d, -w,  h, -d,
    // Bottom
    -w, -h, -d,  w, -h, -d,  w, -h,  d,
    -w, -h, -d,  w, -h,  d, -w, -h,  d
  ];

  const colors = [];
  for (let i = 0; i < coords.length / 3; i++) {
    colors.push(color[0], color[1], color[2]);
  }

  mesh.geo = Gfx3Mesh.buildVertices(coords.length / 3, coords, [], colors);
  mesh.beginVertices(coords.length / 3);
  mesh.setVertices(mesh.geo.vertices);
  mesh.endVertices();

  return mesh;
}

// --- GAME OBJECTS ---

class Tank {
  body: Gfx3Mesh;
  turret: Gfx3Mesh;
  barrel: Gfx3Mesh;
  physicsBody: any;
  velocity: number = 0;
  rotation: number = 0;
  recoil: number = 0;

  constructor() {
    const chassisColor: [number, number, number] = [0.4, 0.5, 0.3];
    const turretColor: [number, number, number] = [0.35, 0.45, 0.25];

    this.body = createBoxMesh(1.5, 0.6, 2.2, chassisColor);
    this.turret = createBoxMesh(1.1, 0.5, 1.1, turretColor);
    this.barrel = createBoxMesh(0.2, 0.2, 1.5, [0.2, 0.2, 0.2]);

    this.physicsBody = gfx3JoltManager.addBox({
      width: 1.5, height: 0.6, depth: 2.2,
      x: 0, y: 1, z: 0,
      motionType: Gfx3Jolt.EMotionType_Dynamic,
      layer: JOLT_LAYER_MOVING,
      settings: { mAngularDamping: 1.0, mLinearDamping: 0.5 }
    });
  }

  update(ts: number, moveDir: { x: number, y: number }, isFiring: boolean = false) {
    const speed = 12;
    const rotSpeed = 4;

    if (isFiring) {
        this.recoil = 0.5;
        console.log("TANK FIRE!");
    }

    this.recoil *= 0.9; // Smoothly return barrel
    const inputStrength = Math.sqrt(moveDir.x * moveDir.x + moveDir.y * moveDir.y);
    
    if (inputStrength > 0.1) {
        // Target rotation based on joystick
        const targetRot = Math.atan2(moveDir.x, -moveDir.y);
        
        // Smoothly rotate tank body towards movement direction
        let diff = targetRot - this.rotation;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        
        this.rotation += diff * rotSpeed * (ts / 1000);
        this.velocity = inputStrength * speed;
    } else {
        this.velocity *= 0.9;
    }

    // Apply movement
    const forward = [Math.sin(this.rotation), 0, Math.cos(this.rotation)];
    const linVel = UT.VEC3_SCALE(forward, this.velocity);
    
    const curVel = this.physicsBody.body.GetLinearVelocity();
    const joltLinVel = new Gfx3Jolt.Vec3(linVel[0], curVel.GetY(), linVel[2]);
    gfx3JoltManager.bodyInterface.SetLinearVelocity(this.physicsBody.body.GetID(), joltLinVel);
    
    // Set physics rotation
    const quat = Quaternion.createFromEuler(0, this.rotation, 0, 'YXZ');
    const joltQuat = new Gfx3Jolt.Quat(quat.x, quat.y, quat.z, quat.w);
    gfx3JoltManager.bodyInterface.SetRotation(this.physicsBody.body.GetID(), joltQuat, Gfx3Jolt.EActivation_Activate);

    // Sync meshes
    const pos = this.physicsBody.body.GetPosition();
    const rot = this.physicsBody.body.GetRotation();
    const q = new Quaternion(rot.GetW(), rot.GetX(), rot.GetY(), rot.GetZ());

    this.body.setPosition(pos.GetX(), pos.GetY(), pos.GetZ());
    this.body.setQuaternion(q);

    this.turret.setPosition(pos.GetX(), pos.GetY() + 0.45, pos.GetZ());
    this.turret.setQuaternion(q);

    // Barrel offset with recoil
    const barrelRelativePos = q.rotateVector([0, 0, 0.8 - this.recoil]);
    this.barrel.setPosition(pos.GetX() + barrelRelativePos[0], pos.GetY() + 0.45 + barrelRelativePos[1], pos.GetZ() + barrelRelativePos[2]);
    this.barrel.setQuaternion(q);
  }

  draw() {
    this.body.draw();
    this.turret.draw();
    this.barrel.draw();
  }
}

class Level {
  floor: Gfx3Mesh;
  trees: Gfx3Mesh[] = [];

  constructor() {
    this.floor = createBoxMesh(100, 1, 100, [0.3, 0.4, 0.2]);
    this.floor.setPosition(0, -0.5, 0);
    
    gfx3JoltManager.addBox({
      width: 100, height: 1, depth: 100,
      x: 0, y: -0.5, z: 0,
      motionType: Gfx3Jolt.EMotionType_Static,
      layer: JOLT_LAYER_NON_MOVING
    });

    // Random lowpoly trees (cones represented by boxes for now)
    for (let i = 0; i < 50; i++) {
        const x = (Math.random() - 0.5) * 80;
        const z = (Math.random() - 0.5) * 80;
        const tree = createBoxMesh(1, 4, 1, [0.2, 0.3, 0.1]);
        tree.setPosition(x, 2, z);
        this.trees.push(tree);
        
        gfx3JoltManager.addBox({
            width: 1, height: 4, depth: 1,
            x, y: 2, z,
            motionType: Gfx3Jolt.EMotionType_Static,
            layer: JOLT_LAYER_NON_MOVING
        });
    }
  }

  draw(cameraPos: vec3) {
    this.floor.draw();
    for (const tree of this.trees) {
        // Distance based degradation (LOD/Culling)
        const d = UT.VEC3_DISTANCE(tree.getPosition(), cameraPos);
        if (d < 50) {
            tree.draw();
        }
    }
  }
}

// --- SCREEN ---

class GameScreen extends Screen {
  camera: Gfx3Camera;
  tank: Tank;
  level: Level;
  moveDir = { x: 0, y: 0 };

  constructor() {
    super();
    this.camera = new Gfx3Camera(0);
    this.tank = new Tank();
    this.level = new Level();
  }

  async onEnter() {
    gfx3PostRenderer.setParam(PostParam.PIXELATION_ENABLED, 1.0);
    gfx3PostRenderer.setParam(PostParam.PIXELATION_WIDTH, 320);
    gfx3PostRenderer.setParam(PostParam.PIXELATION_HEIGHT, 240);
    
    // Desktop Controls
    inputManager.registerAction('keyboard', 'KeyW', 'UP');
    inputManager.registerAction('keyboard', 'KeyS', 'DOWN');
    inputManager.registerAction('keyboard', 'KeyA', 'LEFT');
    inputManager.registerAction('keyboard', 'KeyD', 'RIGHT');
    inputManager.registerAction('keyboard', 'Space', 'FIRE');

    this.camera.setPosition(0, 10, -10);
    this.camera.lookAt(0, 0, 0);
  }

  update(ts: number) {
    inputManager.update(ts);

    // Keyboard handling
    let kbX = 0;
    let kbY = 0;
    if (inputManager.isActiveAction('UP')) kbY -= 1;
    if (inputManager.isActiveAction('DOWN')) kbY += 1;
    if (inputManager.isActiveAction('LEFT')) kbX -= 1;
    if (inputManager.isActiveAction('RIGHT')) kbX += 1;

    // Combine joystick and keyboard
    const combinedMoveDir = { x: this.moveDir.x, y: this.moveDir.y };
    if (kbX !== 0 || kbY !== 0) {
        // Normalize keyboard input
        const mag = Math.sqrt(kbX * kbX + kbY * kbY);
        combinedMoveDir.x = kbX / mag;
        combinedMoveDir.y = kbY / mag;
    }

    const isFiring = inputManager.isJustActiveAction('FIRE') || inputManager.isMouseDown();

    this.tank.update(ts, combinedMoveDir, isFiring);
    gfx3JoltManager.update(ts);

    // Dynamic Camera follow
    const tankPos = this.tank.body.getPosition();
    const camTarget = [tankPos[0], tankPos[1] + 12, tankPos[2] - 15] as vec3;
    const camPos = this.camera.getPosition();
    const lerpedPos = UT.VEC3_LERP(camPos, camTarget, 0.1);
    this.camera.setPosition(lerpedPos[0], lerpedPos[1], lerpedPos[2]);
    this.camera.lookAt(tankPos[0], tankPos[1], tankPos[2]);
  }

  draw() {
    const camPos = this.camera.getPosition();
    this.level.draw(camPos);
    this.tank.draw();
  }

  render(ts: number) {
    gfx3Manager.setDestinationTexture(gfx3PostRenderer.getSourceTexture());
    gfx3Manager.beginDrawing();
    gfx3Manager.beginRender();
    gfx3Manager.beginPassRender(0);
    
    gfx3MeshRenderer.render();
    
    gfx3Manager.endPassRender();
    gfx3Manager.setDestinationTexture(null);
    
    // Post Processing
    gfx3PostRenderer.render(ts, gfx3Manager.getCurrentRenderingTexture());
    
    gfx3Manager.endRender();
    gfx3Manager.endDrawing();
  }
}

// --- UI COMPONENTS ---

const Joystick = ({ onChange }: { onChange: (dir: { x: number, y: number }) => void }) => {
    const [dragging, setDragging] = useState(false);
    const [pos, setPos] = useState({ x: 0, y: 0 });
    const containerRef = useRef<HTMLDivElement>(null);

    const handlePointerDown = (e: React.PointerEvent) => {
        setDragging(true);
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (!dragging || !containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        
        let dx = e.clientX - centerX;
        let dy = e.clientY - centerY;
        
        const dist = Math.sqrt(dx * dx + dy * dy);
        const maxDist = rect.width / 2;
        
        if (dist > maxDist) {
            dx = (dx / dist) * maxDist;
            dy = (dy / dist) * maxDist;
        }
        
        setPos({ x: dx, y: dy });
        onChange({ x: dx / maxDist, y: dy / maxDist });
    };

    const handlePointerUp = () => {
        setDragging(false);
        setPos({ x: 0, y: 0 });
        onChange({ x: 0, y: 0 });
    };

    return (
        <div 
            ref={containerRef}
            className="w-32 h-32 rounded-full border-4 border-white/20 bg-white/5 flex items-center justify-center relative touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
        >
            <motion.div 
                className="w-12 h-12 rounded-full bg-white shadow-xl pointer-events-none"
                animate={{ x: pos.x, y: pos.y }}
                transition={{ type: 'spring', damping: 20, stiffness: 200 }}
            />
        </div>
    );
};

// --- APP COMPONENT ---

const App = () => {
    const [isReady, setIsReady] = useState(false);
    const gameScreenRef = useRef<GameScreen | null>(null);

    useEffect(() => {
        const init = async () => {
            // Give a moment for the DOM to settle
            await new Promise(resolve => setTimeout(resolve, 500));
            
            // Initialization is handled by singleton imports, 
            // but we need to wait for Jolt and WebGPU.
            // gfx3Manager initializes itself on import, but we need to make sure the loop starts.
            
            const screen = new GameScreen();
            gameScreenRef.current = screen;
            screenManager.requestSetScreen(screen);
            
            em.startup(false);
            setIsReady(true);
        };

        init();

        return () => {
            em.pause();
        };
    }, []);

    const handleJoystickChange = (dir: { x: number, y: number }) => {
        if (gameScreenRef.current) {
            gameScreenRef.current.moveDir = dir;
        }
    };

    return (
        <div className="fixed inset-0 w-full h-full pointer-events-none flex flex-col justify-end p-8 overflow-hidden font-sans">
            <AnimatePresence>
                {!isReady && (
                    <motion.div 
                        initial={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 bg-slate-900 flex items-center justify-center z-50 pointer-events-auto"
                    >
                        <div className="text-white text-2xl font-bebas tracking-widest animate-pulse">
                            INITIALIZING ARCADEGPU...
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            <div className="absolute top-8 left-8 pointer-events-auto">
                <h1 className="text-4xl font-bebas text-white drop-shadow-lg tracking-wider">COZY TANK</h1>
                <p className="text-white/60 text-sm tracking-tight">WASD / ARROWS TO MOVE • SPACE TO FIRE</p>
            </div>

            <div className="pointer-events-auto flex justify-between items-center w-full">
                <Joystick onChange={handleJoystickChange} />
                
                <div className="flex flex-col items-end gap-2">
                    <button className="w-16 h-16 rounded-full bg-red-500 shadow-lg border-b-4 border-red-700 active:translate-y-1 active:border-b-0 transition-all flex items-center justify-center text-white font-bold">
                        FIRE
                    </button>
                    <div className="text-white/40 text-xs font-mono uppercase">Version 0.2.1-Alpha</div>
                </div>
            </div>

            <style>{`
                canvas {
                    image-rendering: pixelated;
                }
            `}</style>
        </div>
    );
};

export default App;
