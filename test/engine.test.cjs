const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');

// Load the actual classic scripts, in production order, without a DOM or timers.
function check(name, body) {
    test(name, () => {
        const context = vm.createContext({ assert });
        vm.runInContext('let seed = 119; Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647', context);
        for (const [, file] of read('index.html').matchAll(/<script src="([^"]+)"/g)) {
            vm.runInContext(read(file), context, { filename: file });
            if (file === 'engine.js') break;
        }
        vm.runInContext(`
            const T = GameData.Types, ctx = GAME_CONTEXT;
            function ticks(n) { for (let i=0; i<n; i++) updateGame(); }
            function empty() {
                startGame('Fantasy');
                STAGE.scripts = [{duration: Infinity}];
                PLAYER.grace = 0;
            }
            (${body.toString()})();
        `, context, { filename: name });
    });
}

check('a normal shot is consumed, enemy HP and score change only as intended', () => {
    empty();
    const e = ctx.spawnEnemy('fighter', 300, 400);
    const hit = () => {
        const shot = ctx.spawnBullet('player_normal', 300, e.world.y, {vy: 0});
        collide();
        assert.equal(shot.active, false);
    };
    hit();
    assert.equal(e.hp, 3);
    assert.ok(e.active);
    assert.equal(GAME_STATS.score, 0);
    hit(); hit(); hit();
    collide();
    assert.equal(e.active, false);
    assert.equal(GAME_STATS.score, 150);
    assert.equal(GAME_STATS.kills, 1);
    assert.equal(ENTITIES.filter(e => e.type === T.ITEM).length, 1);
});

check('items are single-use, even while vulnerable, and never cost a life', () => {
    empty();
    for (const kill of [1,3,6,9,12]) {
        GAME_STATS.kills = kill;
        trySpawnItem(300, 700);
        updateGame();
        assert.equal(ENTITIES.length, 1);
    }
    ticks(2);
    assert.equal(GAME_STATS.power, 3);
    assert.equal(GAME_STATS.bombs, 3);
    assert.equal(GAME_STATS.score, 4000);
    assert.equal(GAME_STATS.lives, 3);
});

check('60 ticks per second across common display rates and single age increment', () => {
    for (const hz of [30,60,90,120,144]) {
        empty();
        INPUT.shot = true;
        for (let i=0; i<hz; i++) advanceClock(1000/hz);
        assert.equal(elapsedTicks, 60);
        assert.equal(PLAYER.age, 60);
        assert.equal(ENTITIES.filter(e => e.type === T.P_BULLET).length, 12);
    }
    empty();
    INPUT.shot = true;
    INPUT.x = 1;
    ticks(5);
    assert.equal(ENTITIES.length, 3);
    assert.equal(ENTITIES[1].world.x, 305);
    assert.equal(ENTITIES[2].world.x, 325);
    assert.equal(ENTITIES[2].world.y, 671);
    INPUT.slow = true;
    INPUT.y = 1;
    ticks(1);
    assert.ok(Math.abs(Math.hypot(PLAYER.local.x-325, PLAYER.local.y-700)-2)<1e-8);
});

check('one pulse clears hostile shots, expires and pauses on the simulation clock', () => {
    empty();
    ctx.spawnBullet('red_orb',300,700);
    INPUT.bomb = true;
    ticks(1);
    assert.equal(GAME_STATS.bombs, 1);
    assert.equal(ENTITIES.length, 1);
    assert.equal(pulseTicks, 18);
    pauseGame(true);
    ticks(50);
    assert.equal(pulseTicks, 18);
    pauseGame(false);
    ticks(18);
    assert.equal(pulseTicks, 0);
    assert.equal(GAME_STATS.bombs, 1);
    assert.equal(GAME_STATS.lives, 3);
});

check('overlapping hits cost a single life, respawn waits, retries cancel pending state', () => {
    empty();
    for (let i=0; i<4; i++) ctx.spawnBullet('red_orb',300,700);
    ticks(1);
    assert.equal(GAME_STATS.lives,2);
    pauseGame(true);
    ticks(100);
    assert.equal(respawnTicks,60);
    pauseGame(false);
    ticks(59);
    assert.ok(!PLAYER.active);
    ticks(1);
    assert.ok(PLAYER.active && PLAYER.grace > 0);
    PLAYER.grace=0;
    ticks(1);
    assert.equal(GAME_STATS.lives,1);
    ticks(60);
    PLAYER.grace=0;
    ticks(1);
    assert.equal(CURRENT_STATE,STATE.GAMEOVER);
    ticks(100);
    assert.equal(GAME_STATS.lives,0);
    empty();
    playerHit();
    startGame('Fantasy',2000);
    INPUT.shot = true;
    ticks(100);
    assert.equal(ENTITIES.filter(e=>e.type===T.PLAYER).length,1);
    assert.equal(GAME_STATS.hiscore,2000);
    assert.equal(GAME_STATS.lives,3);
});

check('wave boundary starts the next script exactly once and skips stale update(0)', () => {
    empty();
    const log = [];
    STAGE.scripts = [
        { duration:2, update:t=>log.push('a'+t) },
        { duration:2, onStart:()=>log.push('enter'), update:t=>log.push('b'+t) }
    ];
    ticks(6);
    assert.equal(log.join(','),'a1,a2,enter,b1,b2');
    assert.equal(CURRENT_STATE,STATE.CLEAR);
});

check('burst fire is tick-based and cannot cross pause or restart', () => {
    empty();
    ctx.spawnEnemy('turret',200,50);
    ticks(120);
    assert.equal(ENTITIES.length,3);
    pauseGame(true);
    ticks(60);
    assert.equal(ENTITIES.length,3);
    pauseGame(false);
    ticks(6);
    assert.equal(ENTITIES.length,4);
    empty();
    ticks(25);
    assert.equal(ENTITIES.length,1);
});

check('piercing, split, reflection and shield each use independent collision metadata', () => {
    empty();
    const crate = ctx.spawnEnemy('collision_crate',300,220);
    const laser = ctx.spawnBullet('test_piercing_laser',300,220);
    collide(); collide();
    assert.equal(crate.hp,9);
    assert.ok(laser.active);
    const burst = ctx.spawnBullet('split_burst',300,220);
    collide();
    assert.ok(!burst.active);
    assert.equal(crate.hp,7);
    assert.equal(ENTITIES.filter(e=>e.type===T.P_BULLET).length,2+burst.collision.behavior.count);
    empty();
    STAGE.scripts=['reflect_lab'];
    const orb=ctx.spawnBullet('ricochet_orb',30,300,{vx:-5,vy:3});
    ticks(1);
    assert.ok(orb.vx>0 && orb.vy>0);
    const shield=ctx.spawnEnemy('shield_drone',320,320);
    const front=ctx.spawnBullet('player_normal',320,339);
    collide();
    assert.ok(front.vy>0);
    assert.equal(shield.hp,18);
    ctx.spawnBullet('player_normal',320,301);
    collide();
    assert.equal(shield.hp,17);
});

check('powered shots do not mutate library data and offscreen actors retire', () => {
    empty();
    GAME_STATS.power = 3;
    INPUT.shot = true;
    ctx.spawnEnemy('mage',200,880);
    ctx.spawnBullet('red_orb',300,880);
    GAME_STATS.kills=1;
    trySpawnItem(300,880);
    ticks(1);
    assert.equal(ENTITIES.length,4);
    assert.equal(GameData.Library.Bullets.player_normal.collision.behavior.onHit.value,1);
    INPUT.shot = false;
    ticks(60);
    assert.equal(ENTITIES.length,1);
});

check('first upgrade is reachable before any loss with auto fire alone', () => {
    startGame('Fantasy');
    INPUT.shot=true;
    ticks(305);
    assert.ok(GAME_STATS.power>0);
    assert.equal(GAME_STATS.lives,3);
});

check('every boss requires a final hit and awards its bonus exactly once', () => {
    for (const name of ['Fantasy','Sci-Fi','Bullet Hell']) {
        startGame(name);
        STAGE.waveId = 2;
        enterWave();
        STAGE.timer = 100000;
        ticks(90);
        const boss = ENTITIES.find(e=>e.type===T.BOSS);
        assert.equal(CURRENT_STATE,STATE.PLAY);
        boss.hp=1;
        for(let i=0;i<2;i++)ctx.spawnBullet('player_normal',boss.world.x,boss.world.y);
        collide();
        ticks(50);
        assert.equal(CURRENT_STATE,STATE.CLEAR);
        assert.equal(GAME_STATS.score,boss.score);
    }
});

check('the lab ends after its fourth trial without requiring a boss', () => {
    startGame('Collision Lab');
    INPUT.x=1;
    ticks(40);
    INPUT.x=0;
    ticks(1640);
    assert.equal(STAGE.waveId,3);
    assert.equal(CURRENT_STATE,STATE.PLAY);
    ticks(1);
    assert.equal(CURRENT_STATE,STATE.CLEAR);
});

// End-to-end, no edits to lives, stage, enemies or damage. The pilot steers only
// horizontally, favouring pickups and safe gaps during the next 15 ticks.
check('clear all three routes through movement, shooting and bombs alone', () => {
    for (const pack of ['Fantasy', 'Sci-Fi', 'Bullet Hell']) {
        startGame(pack);
        for (let frame=0; frame<6000 && CURRENT_STATE===STATE.PLAY; frame++) {
            const {x,y} = PLAYER.world;
            const boss = ENTITIES.find(e=>e.type===T.BOSS);
            const items = ENTITIES.filter(e=>e.type===T.ITEM && e.world.y<y+10 &&
                e.world.y>300 && GAME_STATS.power<3).sort((a,b)=>b.world.y-a.world.y);
            const targets = ENTITIES.filter(e=>e.type===T.ENEMY && e.world.y<y-35)
                .sort((a,b)=>Math.abs(x-a.world.x)-Math.abs(x-b.world.x)+(b.world.y-a.world.y)*.1);
            const goal = items[0] || boss || targets[0];
            const aim = goal ? goal.world.x : 300;
            const nearby = ENTITIES.filter(e=>(e.type===T.E_BULLET || e.type===T.ENEMY) &&
                Math.hypot(x-e.world.x,y-e.world.y)<125);
            function risk(offset) {
                let value = Math.abs((x+offset)-aim) + Math.abs(offset)*.15;
                if (x+offset<70 || x+offset>530) value += 500;
                for (const e of nearby) {
                    for (let k=1; k<=15; k+=2) {
                        const px = x + Math.sign(offset)*Math.min(5*k,Math.abs(offset));
                        const dx = px - (e.world.x+(e.vx||0)*k);
                        const dy = y - (e.world.y+(e.vy||2)*k);
                        const distance = Math.hypot(dx,dy)-e.radius;
                        if (distance<14) value += (14-distance)*10;
                    }
                }
                return value;
            }
            const moves = [0,-10,10,-25,25,-45,45,-70,70].map(dx=>({dx, cost:risk(dx)}));
            INPUT.x = Math.sign(moves.sort((a,b)=>a.cost-b.cost)[0].dx);
            INPUT.shot = true;
            INPUT.bomb = PLAYER.grace===0 && nearby.some(e=>Math.hypot(x-e.world.x,y-e.world.y)<e.radius+11);
            updateGame();
        }
        assert.equal(CURRENT_STATE,STATE.CLEAR,pack);
        assert.equal(STAGE.waveId,2);
        assert.ok(GAME_STATS.lives>0 && GAME_STATS.score>0);
    }
});
