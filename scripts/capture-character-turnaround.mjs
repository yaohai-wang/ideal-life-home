import { chromium } from '@playwright/test';
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4183';
const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1080 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/__character-proof', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><title>Pixel residents · 3D turnaround</title><style>
*{box-sizing:border-box}body{margin:0;background:#f7f4eb;color:#424939;font-family:Arial,'Hiragino Sans',sans-serif}header{height:122px;padding:35px 70px 0}h1{font-size:30px;font-weight:600;margin:0 0 12px}header p{font-size:14px;color:#8b8c7c;margin:0}main{margin:0 50px;position:relative;width:1500px;height:880px}canvas{display:block;width:1500px;height:880px}.labels{position:absolute;inset:0;display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(2,1fr);pointer-events:none}.labels div{display:flex;justify-content:center;align-items:flex-end;padding-bottom:18px;font-size:13px;letter-spacing:.14em;color:#747d65}.labels strong{font-weight:normal;color:#404c38;margin-right:18px}footer{height:60px;text-align:center;font-size:12px;color:#8b8c7c;padding-top:8px;letter-spacing:.04em}
</style></head><body><header><h1>小屋里的你 · 立体像素人物</h1><p>已恢复上一版体素造型：层叠黑发、米褐风衣与真实的前后左右视角。</p></header><main><canvas id="proof"></canvas><div class="labels"><div><strong>男生</strong> 正面</div><div><strong>男生</strong> 斜侧面</div><div><strong>男生</strong> 侧面</div><div><strong>男生</strong> 背面</div><div><strong>女生</strong> 正面</div><div><strong>女生</strong> 斜侧面</div><div><strong>女生</strong> 侧面</div><div><strong>女生</strong> 背面</div></div></main><footer>使用庭院与室内的实际人物模型渲染</footer></body></html>` }));
await page.goto(`${baseURL}/__character-proof`);
const result = await page.evaluate(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js');
  const { createPixelPersonModel } = await import('/src/features/characters/PixelPerson.ts');
  const { setCharacter } = await import('/src/features/characters/character-state.ts');
  const canvas = document.getElementById('proof');
  const renderer = new THREE.WebGLRenderer({canvas, antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(1500,880);renderer.setPixelRatio(1);renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.06;
  renderer.setClearColor('#f7f4eb');renderer.clear();renderer.setScissorTest(true);
  const proof=[];
  for(let row=0;row<2;row++)for(let col=0;col<4;col++){
    const character=row===0?'male':'female';setCharacter(character);
    const model=createPixelPersonModel();model.person.rotation.y=[0,-Math.PI/4,Math.PI/2,Math.PI][col];
    const scene=new THREE.Scene();scene.background=new THREE.Color('#f7f4eb');scene.add(model.person);
    scene.add(new THREE.HemisphereLight('#fff0d8','#a89a84',2.0));
    const sun=new THREE.DirectionalLight('#fff3dc',2.4);sun.position.set(-3,6,5);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-2;sun.shadow.camera.right=2;sun.shadow.camera.top=3;sun.shadow.camera.bottom=-2;sun.shadow.normalBias=.015;sun.shadow.bias=-.00005;scene.add(sun);
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(12,12),new THREE.MeshStandardMaterial({color:'#ece6d8',roughness:1}));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;floor.position.y=-.002;scene.add(floor);
    const camera=new THREE.PerspectiveCamera(34,375/440,.1,30);camera.position.set(0,1.13,3.6);camera.lookAt(0,.84,0);
    const x=col*375,nextX=(col+1)*375,y=(1-row)*440;
    renderer.setViewport(x,y,nextX-x,440);renderer.setScissor(x,y,nextX-x,440);renderer.render(scene,camera);
    const bounds=new THREE.Box3().setFromObject(model.body);let meshes=0;model.body.traverse(o=>{if(o.isMesh)meshes++});proof.push({character,model:model.person.userData.model,view:['front','three-quarter','side','back'][col],meshes,height:bounds.max.y-bounds.min.y});
    model.disposeAppearance();floor.geometry.dispose();floor.material.dispose();sun.shadow.map?.dispose();
  }
  renderer.setScissorTest(false);
  return proof;
});
await page.screenshot({path:'artifacts/characters-restored-turnaround.png',fullPage:true});
console.log(JSON.stringify({result,errors},null,2));
await browser.close();
