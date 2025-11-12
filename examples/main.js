import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const manager = new THREE.LoadingManager();
const loadingEl = document.getElementById('loadingBar');
const positionEl = document.getElementById('positionInfo');

manager.onStart = () => loadingEl && (loadingEl.textContent = 'Cargando...');
manager.onProgress = (_, l, t) => loadingEl && (loadingEl.textContent = `Cargando (${l}/${t})`);
manager.onLoad = () => {
  if (loadingEl) loadingEl.style.display = 'none';
  tryPlayBGM();
};

let scene, camera, renderer, mixer, clock;
let player, controls;
let velocity = new THREE.Vector3();
let direction = new THREE.Vector3();
let keys = { w: false, a: false, s: false, d: false, space: false, shift: false };

const speed = 15;
const runMultiplier = 3.0;
const jumpForce = 15;
const gravity = -50;
const floorY = 0;
const fadeDuration = 0.25;

let actions = {};
let activeAction = null;
let listener, bgmAudio, jumpAudio, deathAudio;
let bgmAttemptedPlay = false;

const boundary = {
  minX: -300,
  maxX: 300,
  minZ: -300,
  maxZ: 300
};

let terrainMesh;
let enemies = [];

let enemySpawnTimer = 0;
const enemySpawnInterval = 10;
let maxEnemies = 5;

let isPlayerDead = false;
let playerInitialPosition = new THREE.Vector3(0, floorY, 0);
let enemyInitialPositions = [];
let reviveButton = null;

let obstacles = [];
const obstaclePadding = 1.5;

let enemyTypes = ['Enemy_w', 'Enemy_r'];
let obstacleObjects = [];
let apples = [];
const MAX_APPLES = 5;
let appleCooldown = false;

const GLB_TARGET_SIZE = 35;
const gltfLoader = new GLTFLoader(manager);
const fbxLoader = new FBXLoader(manager);

init();
animate();

function autoScaleTo(object, targetMaxDimension = GLB_TARGET_SIZE) {
  const box = new THREE.Box3().setFromObject(object);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z);
  if (!maxDim || maxDim === 0) return;
  const scale = targetMaxDimension / maxDim;
  object.scale.multiplyScalar(scale);
}

function init() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xddeeff);
  scene.fog = new THREE.Fog(0xddeeff, 100, 600);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1, 2000);
  camera.position.set(0, 100, 200);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444422, 1.0);
  hemiLight.position.set(0, 100, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
  dirLight.position.set(50, 150, 50);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  dirLight.shadow.camera.near = 0.5;
  dirLight.shadow.camera.far = 500;
  dirLight.shadow.camera.left = -350;
  dirLight.shadow.camera.right = 350;
  dirLight.shadow.camera.top = 350;
  dirLight.shadow.camera.bottom = -350;
  scene.add(dirLight);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 50, 0);
  controls.enableDamping = true;

  const textureLoader = new THREE.TextureLoader(manager);
  const rockTexture = textureLoader.load('models/fbx/piso.png');
  rockTexture.wrapS = rockTexture.wrapT = THREE.RepeatWrapping;
  rockTexture.repeat.set(4, 4);
  rockTexture.colorSpace = THREE.SRGBColorSpace;

  const terrainMaterial = new THREE.MeshStandardMaterial({
    map: rockTexture,
    roughness: 0.8,
    metalness: 0.2,
    color: 0x888888
  });

  const terrainGeometry = new THREE.PlaneGeometry(600, 600, 20, 20);
  terrainMesh = new THREE.Mesh(terrainGeometry, terrainMaterial);
  terrainMesh.rotation.x = -Math.PI / 2;
  terrainMesh.position.y = floorY;
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  const rgbeLoader = new RGBELoader(manager);
  rgbeLoader.load('models/rgbe/esenario.hdr', (texture) => {
    texture.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = texture;
  }, undefined, (err) => console.warn('HDR no cargado:', err));

  setupAudio();
  loadPlayer();
  createGLBObstacles();
  createApples();
  for (let i = 0; i < maxEnemies; i++) spawnEnemy();
  createReviveButton();

  clock = new THREE.Clock();
  window.addEventListener('resize', onResize);
  document.addEventListener('keydown', e => handleKey(e, true));
  document.addEventListener('keyup', e => handleKey(e, false));

  const tryPlayOnInteraction = () => {
    tryPlayBGM();
    document.removeEventListener('click', tryPlayOnInteraction);
    document.removeEventListener('keydown', tryPlayOnInteraction);
  };
  document.addEventListener('click', tryPlayOnInteraction);
  document.addEventListener('keydown', tryPlayOnInteraction);
}

function createGLBObstacles() {
  const obstaclePaths = [
    'models/glb/tren.glb',
    'models/glb/autobot_bumblebee.glb',
    'models/glb/s_toilet.glb',
    'models/glb/car.glb'
  ];

  const obstaclePositions = [
    new THREE.Vector3(80, 0, 0),
    new THREE.Vector3(-80, 0, -40),
    new THREE.Vector3(0, 0, 120),
    new THREE.Vector3(-120, 0, 80),
    new THREE.Vector3(100, 0, -100),
    new THREE.Vector3(-60, 0, 160)
  ];

  const obstaclesToCreate = 4;

  for (let i = 0; i < obstaclesToCreate; i++) {
    const obstacleIndex = i % obstaclePaths.length;
    const positionIndex = i % obstaclePositions.length;
    createGLBObstacle(obstaclePaths[obstacleIndex], obstaclePositions[positionIndex], i);
  }
}

function createGLBObstacle(path, position, index) {
  gltfLoader.load(path, (gltf) => {
    const obj = gltf.scene.clone();
    obj.position.copy(position);
    scene.add(obj);
    autoScaleTo(obj, GLB_TARGET_SIZE);
    obj.rotation.y = THREE.MathUtils.randFloat(0, Math.PI * 2);

    obj.traverse(c => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });

    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    box.getSize(size);
    
    const collisionBox = new THREE.Box3(
      new THREE.Vector3(box.min.x + size.x * 0.2, box.min.y, box.min.z + size.z * 0.2),
      new THREE.Vector3(box.max.x - size.x * 0.2, box.max.y, box.max.z - size.z * 0.2)
    );

    const obstacleData = {
      mesh: obj,
      box: collisionBox,
      type: `obstacle_${index + 1}`,
      originalPosition: position.clone()
    };

    obstacles.push(obstacleData);
    obstacleObjects.push(obstacleData);

  }, undefined, (err) => console.error(`Error cargando obstáculo ${path}:`, err));
}

function createApples() {
  for (let i = 0; i < MAX_APPLES; i++) {
    createApple(i);
  }
}

function createApple(index) {
  gltfLoader.load('models/glb/apple.glb', (gltf) => {
    const apple = gltf.scene.clone();
    
    const applePos = getValidApplePosition();
    
    apple.position.copy(applePos);
    autoScaleTo(apple, 8);
    
    apple.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (child.material) {
          child.material.emissive = new THREE.Color(0xff0000);
          child.material.emissiveIntensity = 0.3;
        }
      }
    });
    
    apple.userData = {
      rotationSpeed: 2,
      index: index,
      active: true,
      collected: false
    };
    
    scene.add(apple);
    apples.push(apple);
    
  }, undefined, (err) => console.error('Error cargando manzana:', err));
}

function getValidApplePosition() {
  let position;
  let validPosition = false;
  let attempts = 0;
  
  while (!validPosition && attempts < 50) {
    position = new THREE.Vector3(
      THREE.MathUtils.randFloat(boundary.minX + 30, boundary.maxX - 30),
      10,
      THREE.MathUtils.randFloat(boundary.minZ + 30, boundary.maxZ - 30)
    );
    
    validPosition = true;
    for (let existingApple of apples) {
      if (existingApple.position.distanceTo(position) < 40) {
        validPosition = false;
        break;
      }
    }
    
    if (player && position.distanceTo(player.position) < 50) {
      validPosition = false;
    }
    
    attempts++;
  }
  
  return position;
}

function checkAppleCollisions() {
  if (appleCooldown) return;
  
  apples.forEach((apple, appleIndex) => {
    if (!apple.userData.active || apple.userData.collected) return;
    
    const distanceToPlayer = player.position.distanceTo(apple.position);
    const pickupDistance = 15;
    
    if (distanceToPlayer < pickupDistance) {
      collectApple(appleIndex);
    }
  });
}

function collectApple(appleIndex) {
  const apple = apples[appleIndex];
  apple.userData.collected = true;
  apple.visible = false;
  
  console.log(`🍎 Manzana ${appleIndex + 1} recolectada! Eliminando enemigos cercanos`);
  
  const killRadius = 60;
  let enemiesKilled = 0;
  
  enemies.forEach((enemy, enemyIndex) => {
    if (!enemy.visible || !enemy.userData.active) return;
    
    const distanceToApple = enemy.position.distanceTo(apple.position);
    
    if (distanceToApple < killRadius) {
      killEnemy(enemyIndex);
      enemiesKilled++;
    }
  });
  
  console.log(`💀 ${enemiesKilled} enemigos eliminados por la manzana`);
  
  setTimeout(() => {
    if (appleIndex < apples.length) {
      const newPos = getValidApplePosition();
      apples[appleIndex].position.copy(newPos);
      apples[appleIndex].userData.collected = false;
      apples[appleIndex].visible = true;
    }
  }, 20000);
}

function killEnemy(enemyIndex) {
  if (enemyIndex >= enemies.length) return;
  
  const enemy = enemies[enemyIndex];
  
  enemy.traverse((child) => {
    if (child.isMesh && child.material) {
      child.material.transparent = true;
      child.material.opacity = 0.3;
      child.material.color = new THREE.Color(0xff0000);
    }
  });
  
  enemy.visible = false;
  enemy.userData.active = false;
  
  setTimeout(() => {
    if (enemyIndex < enemies.length && enemies[enemyIndex]) {
      const enemy = enemies[enemyIndex];
      enemy.visible = true;
      enemy.userData.active = true;
      
      enemy.traverse((child) => {
        if (child.isMesh && child.material) {
          child.material.transparent = true;
          child.material.opacity = 0.98;
          child.material.color = new THREE.Color(0xffffff);
        }
      });
      
      let newPos;
      let attempts = 0;
      do {
        newPos = new THREE.Vector3(
          THREE.MathUtils.randFloat(boundary.minX + 20, boundary.maxX - 20),
          0,
          THREE.MathUtils.randFloat(boundary.minZ + 20, boundary.maxZ - 20)
        );
        attempts++;
      } while (player && newPos.distanceTo(player.position) < 80 && attempts < 30);
      
      enemy.position.copy(newPos);
    }
  }, 15000);
}

function setupAudio() {
  listener = new THREE.AudioListener();
  camera.add(listener);

  const audioLoader = new THREE.AudioLoader(manager);
  bgmAudio = new THREE.Audio(listener);
  jumpAudio = new THREE.Audio(listener);
  deathAudio = new THREE.Audio(listener);

  audioLoader.load('models/audio/Song_input.mp3',
    (buffer) => {
      bgmAudio.setBuffer(buffer);
      bgmAudio.setLoop(true);
      bgmAudio.setVolume(0.4);
    }, undefined, (error) => console.error('Error cargando música:', error));

  audioLoader.load('models/audio/jump.mp3',
    (buffer) => {
      jumpAudio.setBuffer(buffer);
      jumpAudio.setVolume(0.6);
    }, undefined, (error) => console.error('Error cargando sonido de salto:', error));

  audioLoader.load('models/audio/sound_death.mp3',
    (buffer) => {
      deathAudio.setBuffer(buffer);
      deathAudio.setVolume(0.7);
    }, undefined, (error) => console.error('Error cargando sonido de muerte:', error));
}

function tryPlayBGM() {
  if (!bgmAttemptedPlay && bgmAudio && bgmAudio.buffer && !bgmAudio.isPlaying) {
    bgmAttemptedPlay = true;
    bgmAudio.play().catch(e => { bgmAttemptedPlay = false; });
  }
}

function loadPlayer() {
  fbxLoader.load('models/fbx/character.fbx', (fbx) => {
    player = fbx;
    scene.add(player);
    autoScaleTo(player, 10);
    player.position.copy(playerInitialPosition);
    autoFixOrientation(player);

    player.traverse((c) => {
      if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; }
    });

    mixer = new THREE.AnimationMixer(player);
    
    // Cargar animaciones
    const anims = {
      idle: 'models/fbx/Defeated.fbx',
      walk: 'models/fbx/Walking.fbx',
      run:  'models/fbx/Run.fbx',
      jump: 'models/fbx/Jump.fbx',
      death: 'models/fbx/Death.fbx'
    };

    const loadAnim = (name, path) => new Promise(res => {
      fbxLoader.load(path, (anim) => {
        if (!anim.animations || anim.animations.length === 0) {
          console.warn(`No se encontraron animaciones en: ${path}`);
          return res();
        }
        const clip = anim.animations[0];
        const action = mixer.clipAction(clip);
        
        // Configurar la animación de muerte de manera especial
        if (name === 'death') {
          action.setLoop(THREE.LoopOnce);
          action.clampWhenFinished = true;
        } else {
          action.setLoop(THREE.LoopRepeat, Infinity);
        }
        
        if (name === 'walk') action.timeScale = 1.2;
        else if (name === 'run') action.timeScale = 2.0;
        
        actions[name] = action;
        console.log(`✅ Animación ${name} cargada - Duración: ${clip.duration.toFixed(2)}s`);
        res();
      }, undefined, (error) => { 
        console.error(`❌ Error cargando animación ${name}:`, error); 
        res(); 
      });
    });

    Promise.all(Object.entries(anims).map(([n, p]) => loadAnim(n, p)))
      .then(() => {
        console.log('🎭 Todas las animaciones cargadas:', Object.keys(actions));
        setAction('idle', 0);
      });
  }, undefined, (err) => console.error('Error cargando character.fbx:', err));
}

function autoFixOrientation(model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);

  if (size.y < Math.max(size.x, size.z) * 0.6) {
    model.rotation.x += Math.PI / 2;
    const box2 = new THREE.Box3().setFromObject(model);
    const size2 = new THREE.Vector3(); box2.getSize(size2);
    if (size2.y < Math.max(size2.x, size2.z) * 0.6) {
      model.rotation.x = 0;
      model.scale.y *= -1;
    }
  }
}

function spawnEnemy() {
  const enemyType = enemyTypes[Math.floor(Math.random() * enemyTypes.length)];

  fbxLoader.load(`models/fbx/${enemyType}.fbx`, (fbx) => {
    const enemy = fbx;

    let spawnPos;
    let attempts = 0;
    do {
      spawnPos = new THREE.Vector3(
        THREE.MathUtils.randFloat(boundary.minX + 20, boundary.maxX - 20),
        0,
        THREE.MathUtils.randFloat(boundary.minZ + 20, boundary.maxZ - 20)
      );
      attempts++;
    } while (player && spawnPos.distanceTo(player.position) < 100 && attempts < 40);

    enemy.position.copy(spawnPos);
    scene.add(enemy);

    autoScaleTo(enemy, 28);
    autoFixOrientation(enemy);

    enemy.rotation.x = 0;
    enemy.rotation.y = 0;
    enemy.rotation.z = 0;

    if (enemyType === 'Enemy_w') {
      enemy.userData.speed = THREE.MathUtils.randFloat(5.0, 7.0);
      enemy.userData.type = 'walker';
    } else if (enemyType === 'Enemy_r') {
      enemy.userData.speed = THREE.MathUtils.randFloat(9.0, 11.0);
      enemy.userData.type = 'runner';
    }

    enemy.userData.detectionRange = 180;
    enemy.userData.attackRange = 25;
    enemy.userData.patrolTimer = 0;
    enemy.userData.active = true;

    const enemyMixer = new THREE.AnimationMixer(enemy);
    if (fbx.animations && fbx.animations.length > 0) {
      const act = enemyMixer.clipAction(fbx.animations[0]);
      act.setLoop(THREE.LoopRepeat, Infinity);
      act.play();
    }
    enemy.userData.mixer = enemyMixer;

    enemy.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (child.material) {
          child.material.transparent = true;
          child.material.opacity = 0.98;
          if (enemyType === 'Enemy_r') {
            child.material.emissive = new THREE.Color(0xff0000);
            child.material.emissiveIntensity = 0.05;
          }
        }
      }
    });

    scene.add(enemy);
    enemies.push(enemy);
    enemyInitialPositions.push({ enemy, position: spawnPos.clone(), mixer: enemyMixer, type: enemyType });

  }, undefined, (err) => console.error('Error cargando enemigo FBX:', err));
}

function checkEnemyObstacleCollision(enemy, intendedPosition) {
  const enemyBox = new THREE.Box3().setFromObject(enemy);
  const enemySize = new THREE.Vector3();
  enemyBox.getSize(enemySize);
  const smallerEnemyBox = new THREE.Box3(
    new THREE.Vector3(
      enemyBox.min.x + enemySize.x * 0.3,
      enemyBox.min.y,
      enemyBox.min.z + enemySize.z * 0.3
    ),
    new THREE.Vector3(
      enemyBox.max.x - enemySize.x * 0.3,
      enemyBox.max.y,
      enemyBox.max.z - enemySize.z * 0.3
    )
  );
  
  const offset = new THREE.Vector3().subVectors(intendedPosition, enemy.position);
  const intendedBox = smallerEnemyBox.clone().translate(offset);

  for (let obstacle of obstacles) {
    if (intendedBox.intersectsBox(obstacle.box)) return true;
  }
  return false;
}

function resolveEnemyObstacleCollision(enemy, intendedPosition) {
  const directions = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1)
  ];

  const moveSpeed = enemy.userData.speed * 0.08;

  for (let dir of directions) {
    const testPosition = enemy.position.clone().add(dir.multiplyScalar(moveSpeed));
    if (!checkEnemyObstacleCollision(enemy, testPosition)) {
      return testPosition;
    }
  }
  return enemy.position.clone();
}

function createReviveButton() {
  reviveButton = document.createElement('button');
  reviveButton.textContent = 'REVIVIR';
  reviveButton.style.position = 'absolute';
  reviveButton.style.top = '50%';
  reviveButton.style.left = '50%';
  reviveButton.style.transform = 'translate(-50%, -50%)';
  reviveButton.style.padding = '15px 30px';
  reviveButton.style.fontSize = '20px';
  reviveButton.style.backgroundColor = '#ff4444';
  reviveButton.style.color = 'white';
  reviveButton.style.border = 'none';
  reviveButton.style.borderRadius = '10px';
  reviveButton.style.cursor = 'pointer';
  reviveButton.style.display = 'none';
  reviveButton.style.zIndex = '1000';
  reviveButton.addEventListener('click', revivePlayer);
  document.body.appendChild(reviveButton);
}

/* ---------- SISTEMA DE MUERTE MEJORADO ---------- */
function triggerDeath() {
  if (isPlayerDead) return;
  
  console.log('💀 Activando muerte del jugador - isPlayerDead ahora true');
  isPlayerDead = true;

  // Detener música
  if (bgmAudio && bgmAudio.isPlaying) {
    bgmAudio.stop();
    console.log('🎵 Música detenida');
  }

  // Reproducir sonido de muerte
  if (deathAudio && deathAudio.buffer) {
    deathAudio.stop();
    deathAudio.play().catch(e => console.log('Error sonido muerte:', e));
    console.log('🔊 Sonido de muerte reproducido');
  } else {
    console.log('⚠️ No hay buffer para sonido de muerte');
  }

  // Detener todas las acciones actuales
  if (mixer) {
    mixer.stopAllAction();
    console.log('🛑 Todas las animaciones detenidas');
  } else {
    console.log('⚠️ No hay mixer');
  }

  // Reproducir animación de muerte si existe
  if (actions['death']) {
    console.log('🎬 Reproduciendo animación de muerte (existe en actions)');
    const deathAction = actions['death'];
    deathAction.reset();
    deathAction.play();
    
    // Mostrar botón después de 2 segundos
    setTimeout(() => {
      console.log('⏰ Timeout terminado, mostrando botón');
      showReviveButton();
    }, 2000);
  } else {
    console.log('⚠️ No hay animación de muerte en actions, mostrando botón inmediatamente');
    showReviveButton();
  }
}

function showReviveButton() {
  if (reviveButton) {
    reviveButton.style.display = 'block';
    console.log('🔘 Botón de revivir mostrado - verifica si aparece en pantalla');
  } else {
    console.log('⚠️ reviveButton no existe');
  }
}

function revivePlayer() {
  if (!player || !isPlayerDead) return;
  
  console.log('🔄 Reviviendo jugador');
  isPlayerDead = false;
  
  if (reviveButton) reviveButton.style.display = 'none';

  // Resetear posición y estado
  player.position.copy(playerInitialPosition);
  velocity.set(0, 0, 0);
  for (let k in keys) keys[k] = false;
  player.rotation.set(0, 0, 0);

  // Detener cualquier animación actual
  if (mixer) {
    mixer.stopAllAction();
  }

  // Reactivar animación idle
  if (mixer && actions['idle']) {
    setAction('idle', 0.5);
  }

  // Reubicar enemigos
  enemies.forEach((enemy, index) => {
    if (enemy && enemyInitialPositions[index]) {
      enemy.position.copy(enemyInitialPositions[index].position);
      enemy.visible = true;
      enemy.userData.active = true;
      
      // Restaurar apariencia normal de los enemigos
      enemy.traverse((child) => {
        if (child.isMesh && child.material) {
          child.material.transparent = true;
          child.material.opacity = 0.98;
          child.material.color = new THREE.Color(0xffffff);
        }
      });
    }
  });

  // Reactivar música
  tryPlayBGM();
}

function handleKey(e, state) {
  if (isPlayerDead) return;
  const k = e.key.toLowerCase();
  if (keys.hasOwnProperty(k)) keys[k] = state;
  if (e.code === 'Space') keys.space = state;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.shift = state;
}

function setAction(name, fade = fadeDuration) {
  if (!actions[name] || activeAction === actions[name]) return;
  const prev = activeAction;
  activeAction = actions[name];
  if (prev) prev.fadeOut(fade);
  activeAction.reset().fadeIn(fade).play();
}

function updatePlayer(delta) {
  if (!player || isPlayerDead) return;

  // Rotar manzanas activas
  apples.forEach(apple => {
    if (apple.userData.active && !apple.userData.collected) {
      apple.rotation.y += delta * apple.userData.rotationSpeed;
    }
  });

  let moveSpeed = speed * (keys.shift ? runMultiplier : 1);
  direction.set(0, 0, 0);
  if (keys.w) direction.z -= 1;
  if (keys.s) direction.z += 1;
  if (keys.a) direction.x -= 1;
  if (keys.d) direction.x += 1;

  const moving = direction.lengthSq() > 0.01;

  let intended = new THREE.Vector3();
  if (moving) {
    direction.normalize();
    const moveX = direction.x * moveSpeed * delta;
    const moveZ = direction.z * moveSpeed * delta;
    intended.set(player.position.x + moveX, player.position.y, player.position.z + moveZ);
  } else {
    intended.copy(player.position);
  }

  let blocked = false;
  const playerCollisionSize = 8;
  
  for (let ob of obstacles) {
    const playerBox = new THREE.Box3(
      new THREE.Vector3(intended.x - playerCollisionSize, floorY, intended.z - playerCollisionSize),
      new THREE.Vector3(intended.x + playerCollisionSize, floorY + 50, intended.z + playerCollisionSize)
    );
    
    if (playerBox.intersectsBox(ob.box)) {
      blocked = true;
      break;
    }
  }

  if (!blocked && moving) {
    const angle = Math.atan2(direction.x, direction.z);
    player.rotation.y = angle;
    player.position.x = THREE.MathUtils.clamp(intended.x, boundary.minX, boundary.maxX);
    player.position.z = THREE.MathUtils.clamp(intended.z, boundary.minZ, boundary.maxZ);
  }

  const isOnGround = player.position.y <= floorY + 0.1;
  if ((keys.space || keys[' ']) && isOnGround && velocity.y === 0) {
    velocity.y = jumpForce;
    if (jumpAudio && jumpAudio.buffer) jumpAudio.play().catch(() => {});
  }
  velocity.y += gravity * delta;
  player.position.y += velocity.y * delta;
  if (player.position.y < floorY) { player.position.y = floorY; velocity.y = 0; }

  const offset = new THREE.Vector3(30, 60, 80);
  const camPos = player.position.clone().add(offset);
  camera.position.lerp(camPos, 0.1);
  controls.target.lerp(player.position, 0.1);
  controls.update();

  const onGround = Math.abs(player.position.y - floorY) < 0.1;
  if (!onGround) setAction('jump');
  else if (moving) setAction(keys.shift ? 'run' : 'walk');
  else setAction('idle');

  // Actualizar UI
  const p = player.position;
  const activeApples = apples.filter(apple => !apple.userData.collected).length;
  let statusText = `X: ${p.x.toFixed(1)} | Y: ${p.y.toFixed(1)} | Z: ${p.z.toFixed(1)} | Enemigos: ${enemies.filter(e => e.visible).length} | Manzanas: ${activeApples}/${MAX_APPLES}`;
  if (isPlayerDead) statusText += ' | 💀 MUERTO';
  if (positionEl) positionEl.textContent = statusText;

  // Verificar colisiones
  checkAppleCollisions();
  updateEnemies(delta);
  checkEnemyCollisions();
  updateEnemySpawning(delta);
}

function updateEnemies(delta) {
  if (isPlayerDead) return;
  
  for (let enemy of enemies) {
    if (!enemy.visible || !enemy.userData.active) continue;
    
    if (enemy.userData.mixer) enemy.userData.mixer.update(delta);

    const distanceToPlayer = enemy.position.distanceTo(player.position);
    let intendedPosition = enemy.position.clone();

    if (distanceToPlayer < enemy.userData.detectionRange) {
      const directionToPlayer = new THREE.Vector3().subVectors(player.position, enemy.position).normalize();
      const moveSpeed = enemy.userData.speed * delta;
      intendedPosition.addScaledVector(directionToPlayer, moveSpeed);

      const angleToPlayer = Math.atan2(directionToPlayer.x, directionToPlayer.z);
      enemy.rotation.y = angleToPlayer;
    } else {
      enemy.userData.patrolTimer = enemy.userData.patrolTimer || 0;
      enemy.userData.patrolTimer -= delta;
      if (enemy.userData.patrolTimer <= 0) {
        enemy.userData.patrolDirection = new THREE.Vector3(
          THREE.MathUtils.randFloat(-1, 1),
          0,
          THREE.MathUtils.randFloat(-1, 1)
        ).normalize();
        enemy.userData.patrolTimer = THREE.MathUtils.randFloat(3, 6);
      }
      const patrolSpeed = enemy.userData.speed * 0.45 * delta;
      intendedPosition.addScaledVector(enemy.userData.patrolDirection, patrolSpeed);
      if (enemy.userData.patrolDirection && enemy.userData.patrolDirection.lengthSq() > 0.01) {
        const patrolAngle = Math.atan2(enemy.userData.patrolDirection.x, enemy.userData.patrolDirection.z);
        enemy.rotation.y = patrolAngle;
      }
    }

    if (checkEnemyObstacleCollision(enemy, intendedPosition)) {
      intendedPosition = resolveEnemyObstacleCollision(enemy, intendedPosition);
    }

    enemy.position.copy(intendedPosition);
    enemy.position.x = THREE.MathUtils.clamp(enemy.position.x, boundary.minX, boundary.maxX);
    enemy.position.z = THREE.MathUtils.clamp(enemy.position.z, boundary.minZ, boundary.maxZ);
    enemy.position.y = 0;
  }
}

function updateEnemySpawning(delta) {
  if (isPlayerDead) return;
  enemySpawnTimer += delta;
  if (enemySpawnTimer >= enemySpawnInterval && enemies.length < maxEnemies) {
    spawnEnemy();
    enemySpawnTimer = 0;
  }
}

function checkEnemyCollisions() {
  if (isPlayerDead) return;
  
  // Calcular la bounding box del jugador (se actualiza cada frame por si hay animaciones)
  const playerBox = new THREE.Box3().setFromObject(player);
  
  for (let enemy of enemies) {
    if (!enemy.visible || !enemy.userData.active) continue;
    
    // Calcular la bounding box del enemigo
    const enemyBox = new THREE.Box3().setFromObject(enemy);
    
    // Opcional: reducir un poco las cajas para que no detecte colisión demasiado pronto (ajusta el 0.1 si es necesario)
    const padding = 0.1; // Factor de reducción (0 = sin padding, 0.2 = reduce 20% por lado)
    const playerSize = new THREE.Vector3();
    playerBox.getSize(playerSize);
    playerBox.min.add(playerSize.clone().multiplyScalar(padding));
    playerBox.max.sub(playerSize.clone().multiplyScalar(padding));
    
    const enemySize = new THREE.Vector3();
    enemyBox.getSize(enemySize);
    enemyBox.min.add(enemySize.clone().multiplyScalar(padding));
    enemyBox.max.sub(enemySize.clone().multiplyScalar(padding));
    
    if (playerBox.intersectsBox(enemyBox)) {
      console.log('💥 Colisión con enemigo detectada por bounding box');
      triggerDeath();
      break;
    }
  }
}

function animate() {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.1);
  
  if (mixer) {
    mixer.update(delta);
  }
  
  updatePlayer(delta);
  renderer.render(scene, camera);
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}