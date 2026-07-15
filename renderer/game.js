// ============================================================
// 三维迷宫游戏 - 10×10×10 正方体
// 三个正交剖面切片视图 + 纯走迷宫玩法
// ============================================================

// ---------- 常量 ----------
const SIZE_X = 10;
const SIZE_Y = 10;
const SIZE_Z = 10;
const TOTAL_CELLS = SIZE_X * SIZE_Y * SIZE_Z;

// ---------- DOM 引用 ----------
const containerXY = document.getElementById("view-xy");
const containerXZ = document.getElementById("view-xz");
const containerYZ = document.getElementById("view-yz");
const posDisplay   = document.getElementById("position");
const timerDisplay = document.getElementById("timer");
const hintCountDisplay = document.getElementById("hint-count");
const hintBtn      = document.getElementById("hint-btn");
const winOverlay   = document.getElementById("win-overlay");
const winTitle     = document.getElementById("win-title");
const winTime      = document.getElementById("win-time");
const winHintInfo  = document.getElementById("win-hint-info");
const restartBtn   = document.getElementById("restart-btn");
const winRestartBtn = document.getElementById("win-restart-btn");

// ---------- 全局状态 ----------
let maze = null;            // Map<string, { +X, -X, +Y, -Y, +Z, -Z }>  墙数据
let playerPos = { x:0, y:0, z:0 };
let startTime = null;
let timerInterval = null;
let gameWon = false;
let hintCount = 0;         // 使用提示次数
let hintUsed = false;      // 是否使用过提示

// ---------- Three.js 初始化 ----------
// 我们用单个 WebGLRenderer + scissor/viewport 方式划分三个视图
// 但 scissor 方式对 UI 元素（label）和 resize 处理较复杂，
// 这里采用更稳健的方案：每个视图独立的 renderer。

function makeRenderer(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setClearColor(0x16213e);
  container.appendChild(renderer.domElement);
  return renderer;
}

const rendererXY = makeRenderer(containerXY);
const rendererXZ = makeRenderer(containerXZ);
const rendererYZ = makeRenderer(containerYZ);

// 场景和相机（每个视图独立）
const sceneXY = new THREE.Scene();
const sceneXZ = new THREE.Scene();
const sceneYZ = new THREE.Scene();

// 正交相机
function makeOrthoCamera() {
  // frustumSize 设为略大于 10 格的范围以留边距
  const frustumSize = 12;
  const aspect = 1; // 我们会 resize 时更新
  return new THREE.OrthographicCamera(
    -frustumSize / 2, frustumSize / 2,
    frustumSize / 2, -frustumSize / 2,
    -50, 50
  );
}

const cameraXY = makeOrthoCamera();
const cameraXZ = makeOrthoCamera();
const cameraYZ = makeOrthoCamera();

// ============================================================
// 三个视图的相机设置
// ============================================================
//
// XY 视图（左上）：从 +Z 俯视 XY 平面
//   屏幕：X轴→右，Y轴→上
//   相机在 Z=20 处向下看，up 指向世界 Y
//
// XZ 视图（右上）：从 -Y 正前方看 XZ 平面
//   屏幕：X轴→右，Z轴→上
//   相机在 Y=-20 处向前看，up 指向世界 Z
//
// YZ 视图（左下）：从 +X 正右侧看 YZ 平面
//   屏幕：Y轴→右，Z轴→上
//   相机在 X=20 处向左看，up 指向世界 Z
//   → 起点(0,0)在左下角，终点(9,9)在右上角
//   → W(+Y)向右移，空格(+Z)向上移

// XY：从正上方俯视
cameraXY.position.set(5, 5, 20);
cameraXY.up.set(0, 1, 0);
cameraXY.lookAt(5, 5, 0);

// XZ：从正前方（-Y）看
cameraXZ.position.set(5, -20, 5);
cameraXZ.up.set(0, 0, 1);
cameraXZ.lookAt(5, 0, 5);

// YZ：从正右侧（+X）往左看，Y轴→右，Z轴→上，起点左下角终点右上角
cameraYZ.position.set(20, 5, 5);
cameraYZ.up.set(0, 0, 1);
cameraYZ.lookAt(0, 5, 5);

// ---------- 网格背景 ----------
// 每个视图的网格画在对应的切片平面上
function createGridXY(scene) {
  const n = 10;
  const mat = new THREE.LineBasicMaterial({ color: 0x334155, depthTest: false, depthWrite: false });
  const pts = [];
  for (let i = 0; i <= n; i++) {
    pts.push(new THREE.Vector3(0, i, 0), new THREE.Vector3(n, i, 0)); // Y方向线
    pts.push(new THREE.Vector3(i, 0, 0), new THREE.Vector3(i, n, 0)); // X方向线
  }
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const grid = new THREE.LineSegments(geom, mat);
  grid.name = "grid";
  grid.renderOrder = 0;
  scene.add(grid);
}

function createGridXZ(scene) {
  const n = 10;
  const mat = new THREE.LineBasicMaterial({ color: 0x334155, depthTest: false, depthWrite: false });
  const pts = [];
  for (let i = 0; i <= n; i++) {
    pts.push(new THREE.Vector3(0, 0, i), new THREE.Vector3(n, 0, i)); // Z方向线（在 y=0 平面沿 X）
    pts.push(new THREE.Vector3(i, 0, 0), new THREE.Vector3(i, 0, n)); // X方向线（在 y=0 平面沿 Z）
  }
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const grid = new THREE.LineSegments(geom, mat);
  grid.name = "grid";
  grid.renderOrder = 0;
  scene.add(grid);
}

function createGridYZ(scene) {
  const n = 10;
  const mat = new THREE.LineBasicMaterial({ color: 0x334155, depthTest: false, depthWrite: false });
  const pts = [];
  for (let i = 0; i <= n; i++) {
    // 水平线：固定 z=i，沿 Y 轴从左到右 (0,i)→(10,i)
    pts.push(new THREE.Vector3(0, 0, i), new THREE.Vector3(0, n, i));
    // 竖直线：固定 y=i，沿 Z 轴从下到上 (i,0)→(i,10)
    pts.push(new THREE.Vector3(0, i, 0), new THREE.Vector3(0, i, n));
  }
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const grid = new THREE.LineSegments(geom, mat);
  grid.name = "grid";
  grid.renderOrder = 0;
  scene.add(grid);
}

createGridXY(sceneXY);
createGridXZ(sceneXZ);
createGridYZ(sceneYZ);

// ---------- 迷宫生成：迭代栈实现的三维递归回溯 ----------

/**
 * 每个格子存储 6 面墙，key = "x,y,z"
 * 初始所有墙都存在，生成算法逐步打通。
 */
function key(x, y, z) {
  return `${x},${y},${z}`;
}

function neighborKey(x, y, z, dir) {
  switch (dir) {
    case "+X": return key(x + 1, y, z);
    case "-X": return key(x - 1, y, z);
    case "+Y": return key(x, y + 1, z);
    case "-Y": return key(x, y - 1, z);
    case "+Z": return key(x, y, z + 1);
    case "-Z": return key(x, y, z - 1);
    default: return null;
  }
}

/** 对面方向 */
function oppositeDir(dir) {
  const map = { "+X": "-X", "-X": "+X", "+Y": "-Y", "-Y": "+Y", "+Z": "-Z", "-Z": "+Z" };
  return map[dir];
}

/** 方向对应的偏移 */
function dirOffset(dir) {
  const map = {
    "+X": { dx: 1, dy: 0, dz: 0 },
    "-X": { dx: -1, dy: 0, dz: 0 },
    "+Y": { dx: 0, dy: 1, dz: 0 },
    "-Y": { dx: 0, dy: -1, dz: 0 },
    "+Z": { dx: 0, dy: 0, dz: 1 },
    "-Z": { dx: 0, dy: 0, dz: -1 },
  };
  return map[dir];
}

function generateMaze() {
  // 初始化：所有格子所有墙都存在
  const m = new Map();
  for (let x = 0; x < SIZE_X; x++) {
    for (let y = 0; y < SIZE_Y; y++) {
      for (let z = 0; z < SIZE_Z; z++) {
        m.set(key(x, y, z), {
          "+X": true,
          "-X": true,
          "+Y": true,
          "-Y": true,
          "+Z": true,
          "-Z": true,
          visited: false,
        });
      }
    }
  }

  const dirs = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"];

  // 使用迭代栈实现 DFS，防止 10×10×10 = 1000 格递归栈溢出
  const stack = [];

  // 从 (0,0,0) 开始
  const startCell = m.get(key(0, 0, 0));
  startCell.visited = true;
  stack.push({ x: 0, y: 0, z: 0 });

  let visitedCount = 1;

  while (stack.length > 0) {
    const current = stack[stack.length - 1]; // peek 栈顶
    const { x, y, z } = current;

    // 找出当前格子未访问的邻居方向
    const unvisitedDirs = [];
    for (const d of dirs) {
      const off = dirOffset(d);
      const nx = x + off.dx;
      const ny = y + off.dy;
      const nz = z + off.dz;
      if (nx >= 0 && nx < SIZE_X && ny >= 0 && ny < SIZE_Y && nz >= 0 && nz < SIZE_Z) {
        const neighbor = m.get(key(nx, ny, nz));
        if (!neighbor.visited) {
          unvisitedDirs.push(d);
        }
      }
    }

    if (unvisitedDirs.length > 0) {
      // 随机选一个未访问邻居
      const chosen = unvisitedDirs[Math.floor(Math.random() * unvisitedDirs.length)];
      const off = dirOffset(chosen);
      const nx = x + off.dx;
      const ny = y + off.dy;
      const nz = z + off.dz;

      // 打通当前格子和邻居之间的墙
      const curCell = m.get(key(x, y, z));
      const neighborCell = m.get(key(nx, ny, nz));
      curCell[chosen] = false;
      neighborCell[oppositeDir(chosen)] = false;

      // 标记访问并入栈
      neighborCell.visited = true;
      visitedCount++;
      stack.push({ x: nx, y: ny, z: nz });
    } else {
      // 无未访问邻居，回溯
      stack.pop();
    }
  }

  // 清理 visited 标记
  for (const cell of m.values()) {
    delete cell.visited;
  }

  // 打通入口：起点 (0,0,0) 的 -Y 面墙
  const entry = m.get(key(0, 0, 0));
  entry["-Y"] = false;

  // 打通出口：终点 (9,9,9) 的 +Z 面墙
  const exit = m.get(key(SIZE_X - 1, SIZE_Y - 1, SIZE_Z - 1));
  exit["+Z"] = false;

  console.log(`迷宫生成完成，访问格子数: ${visitedCount}/${TOTAL_CELLS}`);
  return m;
}

// ---------- BFS 连通性验证 + 最短路径 ----------
// 从任意起点到终点的 BFS，返回可达性、距离和下一步方向
function bfsToGoal(mazeMap, fromX, fromY, fromZ) {
  const startK = key(fromX, fromY, fromZ);
  const goalK = key(SIZE_X - 1, SIZE_Y - 1, SIZE_Z - 1);

  if (startK === goalK) return { reachable: true, distance: 0, nextDir: null, fullSteps: [] };

  const visited = new Set();
  const parentMap = new Map();
  const queue = [{ k: startK, dist: 0 }];
  visited.add(startK);

  while (queue.length > 0) {
    const { k, dist } = queue.shift();

    if (k === goalK) {
      // 回溯构建完整路径
      const fullSteps = [];
      let cur = k;
      while (parentMap.has(cur)) {
        const { from, dir } = parentMap.get(cur);
        fullSteps.unshift(dir);
        cur = from;
      }
      return { reachable: true, distance: dist, nextDir: fullSteps[0], fullSteps };
    }

    const [x, y, z] = k.split(",").map(Number);
    const cell = mazeMap.get(k);

    const dirs = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"];
    for (const d of dirs) {
      if (!cell[d]) {
        const off = dirOffset(d);
        const nk = key(x + off.dx, y + off.dy, z + off.dz);
        if (mazeMap.has(nk) && !visited.has(nk)) {
          visited.add(nk);
          parentMap.set(nk, { from: k, dir: d });
          queue.push({ k: nk, dist: dist + 1 });
        }
      }
    }
  }

  return { reachable: false, distance: -1, nextDir: null, fullSteps: [] };
}

// ---------- 切片视图构建 ----------

/** 世界坐标偏移：让所有绘制内容居中在网格内 */
const OFFSET = { x: 0, y: 0, z: 0 };

/**
 * 线段颜色按方向区分
 */
function wallColor(dir) {
  switch (dir) {
    case "+X": return 0x3b82f6; // 蓝
    case "-X": return 0x60a5fa; // 浅蓝
    case "+Y": return 0x22c55e; // 绿
    case "-Y": return 0x4ade80; // 浅绿
    case "+Z": return 0xf59e0b; // 金
    case "-Z": return 0xfbbf24; // 浅金
    default: return 0x94a3b8;
  }
}

/**
 * 在场景中画一条线段
 */
function drawLine(scene, x1, y1, z1, x2, y2, z2, color = 0x94a3b8) {
  const geom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(x1, y1, z1),
    new THREE.Vector3(x2, y2, z2),
  ]);
  const mat = new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false });
  const line = new THREE.LineSegments(geom, mat);
  line.renderOrder = 1;
  scene.add(line);
}

/**
 * 清除场景中除 grid 以外的所有物体
 */
function clearDynamicObjects(scene) {
  const toRemove = [];
  scene.traverse((obj) => {
    if (obj.name !== "grid" && obj !== scene) {
      toRemove.push(obj);
    }
  });
  for (const obj of toRemove) {
    if (obj.parent) obj.parent.remove(obj);
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  }
}

/**
 * 高亮单元格（玩家 / 终点）
 */
function drawHighlight(scene, x, y, z, size, color, plane) {
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false });
  let geom;
  const mesh = new THREE.Mesh();
  mesh.material = mat;
  mesh.renderOrder = 1;

  if (plane === "xy") {
    // 在 z 平面画矩形
    geom = new THREE.PlaneGeometry(size, size);
    mesh.geometry = geom;
    mesh.position.set(x + size / 2, y + size / 2, 0.01);
  } else if (plane === "xz") {
    // 在 y 平面画矩形
    geom = new THREE.PlaneGeometry(size, size);
    mesh.geometry = geom;
    mesh.position.set(x + size / 2, 0.01, z + size / 2);
    mesh.rotation.x = -Math.PI / 2;
  } else if (plane === "yz") {
    // 直接用自定义几何体，在 x 平面（YZ 平面）画矩形
    const h = size;
    const verts = new Float32Array([
      0, 0, 0,  0, h, 0,  0, 0, h,   // 三角形1
      0, h, 0,  0, h, h,  0, 0, h    // 三角形2
    ]);
    geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.computeVertexNormals();
    mesh.geometry = geom;
    // 矩形从 (y,z) 到 (y+size, z+size)，在 x=0.01 平面
    mesh.position.set(0.01, y, z);
  }
  scene.add(mesh);
}

/**
 * 画出玩家红点标记
 */
function drawPlayerMarker(scene, x, y, z, plane) {
  // 红色实心圆 → 使用 sphere
  const geom = new THREE.SphereGeometry(0.25, 16, 16);
  const mat = new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false, depthWrite: false });
  const marker = new THREE.Mesh(geom, mat);
  marker.renderOrder = 2;

  if (plane === "xy") {
    marker.position.set(x + 0.5, y + 0.5, 0.05);
  } else if (plane === "xz") {
    marker.position.set(x + 0.5, 0.05, z + 0.5);
  } else if (plane === "yz") {
    marker.position.set(0.05, y + 0.5, z + 0.5);
  }
  scene.add(marker);
}

/**
 * 画出终点金色标记
 */
function drawGoalMarker(scene, gx, gy, gz, plane) {
  const geom = new THREE.BoxGeometry(0.35, 0.35, 0.35);
  const mat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false, depthWrite: false });
  const marker = new THREE.Mesh(geom, mat);
  marker.renderOrder = 2;

  if (plane === "xy") {
    marker.position.set(gx + 0.5, gy + 0.5, 0.1);
  } else if (plane === "xz") {
    marker.position.set(gx + 0.5, 0.1, gz + 0.5);
  } else if (plane === "yz") {
    marker.position.set(0.1, gy + 0.5, gz + 0.5);
  }
  scene.add(marker);
}

// 终点坐标
const GOAL = { x: SIZE_X - 1, y: SIZE_Y - 1, z: SIZE_Z - 1 };

/**
 * 重建 XY 视图（俯视，固定 Z = playerPos.z）
 * 只绘制当前 Z 层的墙壁，构成平面迷宫图
 */
function buildXYView() {
  clearDynamicObjects(sceneXY);

  const z = playerPos.z;

  for (let x = 0; x < SIZE_X; x++) {
    for (let y = 0; y < SIZE_Y; y++) {
      const cell = maze.get(key(x, y, z));
      if (!cell) continue;

      // 为避免重复绘制，只画 +X、+Y 方向的墙
      // 边界上的 -X（x=0）、-Y（y=0）需要画
      if (cell["+X"]) {
        drawLine(sceneXY, x + 1, y, 0, x + 1, y + 1, 0, wallColor("+X"));
      }
      if (cell["+Y"]) {
        drawLine(sceneXY, x, y + 1, 0, x + 1, y + 1, 0, wallColor("+Y"));
      }
      if (cell["-X"] && x === 0) {
        drawLine(sceneXY, 0, y, 0, 0, y + 1, 0, wallColor("-X"));
      }
      if (cell["-Y"] && y === 0) {
        drawLine(sceneXY, x, 0, 0, x + 1, 0, 0, wallColor("-Y"));
      }
    }
  }

  // 玩家红点
  drawPlayerMarker(sceneXY, playerPos.x, playerPos.y, 0, "xy");

  // 终点标记（如果终点在当前 Z 层）
  if (GOAL.z === playerPos.z) {
    drawGoalMarker(sceneXY, GOAL.x, GOAL.y, GOAL.z, "xy");
  }
}

/**
 * 重建 XZ 视图（从 -Y 看，固定 Y = playerPos.y）
 * 绘制的是 XZ 平面：X 方向线段 = 垂直墙的剖面，Z 方向线段 = 地板/天花板剖面
 */
function buildXZView() {
  clearDynamicObjects(sceneXZ);

  const y = playerPos.y;

  for (let x = 0; x < SIZE_X; x++) {
    for (let z = 0; z < SIZE_Z; z++) {
      const cell = maze.get(key(x, y, z));
      if (!cell) continue;

      // 只画 +X、+Z 方向，及边界上的 -X（x=0）、-Z（z=0）
      if (cell["+X"]) {
        drawLine(sceneXZ, x + 1, 0, z, x + 1, 0, z + 1, wallColor("+X"));
      }
      if (cell["+Z"]) {
        drawLine(sceneXZ, x, 0, z + 1, x + 1, 0, z + 1, wallColor("+Z"));
      }
      if (cell["-X"] && x === 0) {
        drawLine(sceneXZ, 0, 0, z, 0, 0, z + 1, wallColor("-X"));
      }
      if (cell["-Z"] && z === 0) {
        drawLine(sceneXZ, x, 0, 0, x + 1, 0, 0, wallColor("-Z"));
      }
    }
  }

  drawPlayerMarker(sceneXZ, playerPos.x, 0, playerPos.z, "xz");

  if (GOAL.y === playerPos.y) {
    drawGoalMarker(sceneXZ, GOAL.x, GOAL.y, GOAL.z, "xz");
  }
}

/**
 * 重建 YZ 视图（从 +X 看，固定 X = playerPos.x）
 * 绘制的是 YZ 平面：Y 方向线段 = 垂直墙的剖面，Z 方向线段 = 地板/天花板剖面
 */
function buildYZView() {
  clearDynamicObjects(sceneYZ);

  const x = playerPos.x;

  for (let y = 0; y < SIZE_Y; y++) {
    for (let z = 0; z < SIZE_Z; z++) {
      const cell = maze.get(key(x, y, z));
      if (!cell) continue;

      // 只画 +Y、+Z 方向，及边界上的 -Y（y=0）、-Z（z=0）
      if (cell["+Y"]) {
        drawLine(sceneYZ, 0, y + 1, z, 0, y + 1, z + 1, wallColor("+Y"));
      }
      if (cell["+Z"]) {
        drawLine(sceneYZ, 0, y, z + 1, 0, y + 1, z + 1, wallColor("+Z"));
      }
      if (cell["-Y"] && y === 0) {
        drawLine(sceneYZ, 0, 0, z, 0, 0, z + 1, wallColor("-Y"));
      }
      if (cell["-Z"] && z === 0) {
        drawLine(sceneYZ, 0, y, 0, 0, y + 1, 0, wallColor("-Z"));
      }
    }
  }

  // 玩家红点
  drawPlayerMarker(sceneYZ, 0, playerPos.y, playerPos.z, "yz");

  if (GOAL.x === playerPos.x) {
    drawGoalMarker(sceneYZ, GOAL.x, GOAL.y, GOAL.z, "yz");
  }
}

/** 重建所有三个视图 */
function rebuildAllViews() {
  buildXYView();
  buildXZView();
  buildYZView();
}

// ---------- 移动逻辑 ----------
function canMove(dx, dy, dz) {
  const { x, y, z } = playerPos;
  const cell = maze.get(key(x, y, z));

  // 判断移动方向对应的墙
  if (dx === 1 && cell["+X"]) return false;
  if (dx === -1 && cell["-X"]) return false;
  if (dy === 1 && cell["+Y"]) return false;
  if (dy === -1 && cell["-Y"]) return false;
  if (dz === 1 && cell["+Z"]) return false;
  if (dz === -1 && cell["-Z"]) return false;

  // 边界检查
  const nx = x + dx;
  const ny = y + dy;
  const nz = z + dz;
  if (nx < 0 || nx >= SIZE_X || ny < 0 || ny >= SIZE_Y || nz < 0 || nz >= SIZE_Z) return false;

  return true;
}

function movePlayer(dx, dy, dz) {
  if (gameWon) return;
  if (!canMove(dx, dy, dz)) return;

  playerPos.x += dx;
  playerPos.y += dy;
  playerPos.z += dz;

  updatePositionDisplay();
  rebuildAllViews();

  // 检查是否到达终点
  if (playerPos.x === GOAL.x && playerPos.y === GOAL.y && playerPos.z === GOAL.z) {
    winGame();
  }
}

// ---------- 计时 ----------
function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function startTimer() {
  startTime = Date.now();
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    timerDisplay.textContent = `用时: ${formatTime(elapsed)}`;
  }, 200);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function getElapsed() {
  if (!startTime) return 0;
  return Math.floor((Date.now() - startTime) / 1000);
}

// ---------- UI 更新 ----------
function updatePositionDisplay() {
  posDisplay.textContent = `X:${playerPos.x} Y:${playerPos.y} Z:${playerPos.z}`;
}

function updateHintDisplay() {
  hintCountDisplay.textContent = `提示: ${hintCount} 步`;
  // 已通关则禁用，否则始终可用（实时 BFS 总能找到路径）
  hintBtn.disabled = gameWon;
}

function doHintStep() {
  if (gameWon) return;

  // 实时计算从当前位置到终点的最短路径
  const result = bfsToGoal(maze, playerPos.x, playerPos.y, playerPos.z);
  if (!result.reachable || !result.nextDir) return; // 已在终点或无路径

  hintUsed = true;
  hintCount++;
  const off = dirOffset(result.nextDir);

  playerPos.x += off.dx;
  playerPos.y += off.dy;
  playerPos.z += off.dz;

  updatePositionDisplay();
  updateHintDisplay();
  rebuildAllViews();

  if (playerPos.x === GOAL.x && playerPos.y === GOAL.y && playerPos.z === GOAL.z) {
    winGame();
  }
}

function winGame() {
  gameWon = true;
  stopTimer();
  const elapsed = getElapsed();
  winTime.textContent = `用时: ${formatTime(elapsed)}`;
  if (hintUsed) {
    winTitle.textContent = "通关！（使用提示）";
    winHintInfo.textContent = `共使用 ${hintCount} 次提示`;
    winHintInfo.style.display = "block";
  } else {
    winTitle.textContent = "恭喜通关！";
    winHintInfo.style.display = "none";
  }
  hintBtn.disabled = true;
  winOverlay.classList.remove("hidden");
}

// ---------- 重新开始 ----------
function restartGame() {
  stopTimer();
  gameWon = false;
  winOverlay.classList.add("hidden");
  hintUsed = false;
  hintCount = 0;
  hintBtn.disabled = false;
  maze = generateMaze();

  const result = bfsToGoal(maze, 0, 0, 0);
  console.log(`迷宫连通: ${result.reachable ? "OK" : "FAIL"}`);
  console.log(`最短路径步数: ${result.distance}`);

  playerPos = { x: 0, y: 0, z: 0 };
  updatePositionDisplay();
  updateHintDisplay();
  rebuildAllViews();
  startTimer();
}

// ---------- 键盘事件 ----------
window.addEventListener("keydown", (e) => {
  if (gameWon) {
    if (e.key === "r" || e.key === "R") {
      restartGame();
    }
    return;
  }

  switch (e.key) {
    case "w":
    case "W":
      movePlayer(0, 1, 0);
      break;
    case "s":
    case "S":
      movePlayer(0, -1, 0);
      break;
    case "a":
    case "A":
      movePlayer(-1, 0, 0);
      break;
    case "d":
    case "D":
      movePlayer(1, 0, 0);
      break;
    case " ":
      e.preventDefault();
      movePlayer(0, 0, 1); // +Z
      break;
    case "Shift":
      movePlayer(0, 0, -1); // -Z
      break;
    case "h":
    case "H":
      doHintStep();
      break;
    case "r":
    case "R":
      restartGame();
      break;
    default:
      break;
  }
});

// ---------- 按钮事件 ----------
restartBtn.addEventListener("click", restartGame);
winRestartBtn.addEventListener("click", restartGame);
hintBtn.addEventListener("click", doHintStep);

// ---------- 响应窗口大小变化 ----------
// 记录上次尺寸，避免每帧不必要的 setSize
let lastSizes = { xy: [0, 0], xz: [0, 0], yz: [0, 0] };

function resizeRenderer(renderer, camera, container, lastSize) {
  const rect = container.getBoundingClientRect();
  const w = Math.floor(rect.width);
  const h = Math.floor(rect.height);
  if (w <= 0 || h <= 0) return;

  // 尺寸没变则跳过
  if (w === lastSize[0] && h === lastSize[1]) return;
  lastSize[0] = w;
  lastSize[1] = h;

  // setSize 会自动同步 canvas 的 CSS width/height 和 drawing buffer
  renderer.setSize(w, h);
  renderer.setPixelRatio(window.devicePixelRatio);

  const aspect = w / h;
  // 迷宫内容范围 0~10，加 1 格边距 = 12 格世界单位
  const worldRange = 12;
  let frustumHeight, frustumWidth;
  if (aspect >= 1) {
    frustumHeight = worldRange;
    frustumWidth = worldRange * aspect;
  } else {
    frustumWidth = worldRange;
    frustumHeight = worldRange / aspect;
  }
  camera.left = -frustumWidth / 2;
  camera.right = frustumWidth / 2;
  camera.top = frustumHeight / 2;
  camera.bottom = -frustumHeight / 2;
  // 所有相机都 lookAt 各自切片平面的中心点 (5, 5)
  camera.updateProjectionMatrix();
}

function resizeAll() {
  resizeRenderer(rendererXY, cameraXY, containerXY, lastSizes.xy);
  resizeRenderer(rendererXZ, cameraXZ, containerXZ, lastSizes.xz);
  resizeRenderer(rendererYZ, cameraYZ, containerYZ, lastSizes.yz);
}

window.addEventListener("resize", () => {
  // reset 尺寸缓存，强制下一帧重新设置
  lastSizes.xy = [0, 0];
  lastSizes.xz = [0, 0];
  lastSizes.yz = [0, 0];
});

// ---------- 渲染循环 ----------
function animate() {
  requestAnimationFrame(animate);

  resizeAll();

  rendererXY.render(sceneXY, cameraXY);
  rendererXZ.render(sceneXZ, cameraXZ);
  rendererYZ.render(sceneYZ, cameraYZ);
}

// ---------- 启动游戏 ----------
function initGame() {
  maze = generateMaze();

  const result = bfsToGoal(maze, 0, 0, 0);
  console.log(`迷宫连通: ${result.reachable ? "OK" : "FAIL"}`);
  console.log(`最短路径步数: ${result.distance}`);
  hintUsed = false;
  hintCount = 0;

  playerPos = { x: 0, y: 0, z: 0 };
  updatePositionDisplay();
  updateHintDisplay();

  // 重置尺寸缓存，确保首次渲染正确设置 canvas 尺寸
  lastSizes.xy = [0, 0];
  lastSizes.xz = [0, 0];
  lastSizes.yz = [0, 0];
  rebuildAllViews();
  resizeAll();
  startTimer();
}

initGame();
animate();