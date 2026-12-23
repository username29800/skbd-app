/* sboard pad: the point-and-flip menu, quiver (quick function history) and the top bar.
 *
 * The menu is a list of wide horizontal entries (for an input end used without looking at a screen). A group is a
 * dropdown: unfolded, its entries come right under its anchor in the same panel; the margins above and below the list
 * scroll it. Choosing an entry that changes the canvas / a segment / a snippet directly first enlarges it in the middle
 * of the menu area, with its description: tap it again to run it, anywhere else to go back. Folding and unfolding,
 * changing a parameter and entries that only run a function (no tool) run at once. */
(function (root) {
  'use strict';
  const SB = root.SB, S = SB.S, App = SB.App, Tools = SB.Tools, { h, fill, toast } = SB.util;
  const UI = SB.UI = {};
  const F = () => SB.Features;
  const st = () => S.settings;
  const save = () => { App.save(); App.render(); };

  /* ---------------- node constructors ---------------- */
  const sub = (id, label, icon, items, o) => Object.assign({ id, label, icon, kind: 'sub', items }, o);
  const tool = (id, label, icon, o) => Object.assign({ id, label, icon, kind: 'tool', run: () => Tools.set(id), cur: () => S.tool === id && !S.pick }, o);
  const act = (id, label, icon, run, o) => Object.assign({ id, label, icon, kind: 'action', run }, o);
  const chg = (id, label, icon, desc, run, o) => Object.assign({ id, label, icon, kind: 'change', desc, run }, o);
  const param = (id, label, icon, p, o) => Object.assign({ id, label, icon, kind: 'param', param: p, value: () => fmtParam(p) }, o);
  const num = (id, label, icon, get, set, o) => param(id, label, icon, Object.assign({ type: 'num', get, set: v => { set(v); save(); }, step: 1, min: 0, max: 1e9 }, o));
  const bool = (id, label, icon, get, set) => param(id, label, icon, { type: 'bool', get, set: v => { set(v); save(); } });
  const choice = (id, label, icon, get, set, choices) => param(id, label, icon, { type: 'choice', get, set: v => { set(v); save(); }, choices });
  const textp = (id, label, icon, get, set, o) => param(id, label, icon, Object.assign({ type: 'text', get, set: v => { set(v); save(); } }, o));
  function fmtParam(p) {
    const v = p.get();
    if (p.type === 'bool') return v ? _t('켬') : _t('끔');
    if (p.type === 'choice') { const c = p.choices().find(x => x[0] === v); return c ? c[1] : String(v); }
    if (p.type === 'num') return String(+(+v).toFixed(2));
    return String(v == null ? '' : v).slice(0, 18);
  }
  const advas = () => { const c = App.canvasInfo(); return !!(c && c.kind === 'advas'); };
  const segObjOn = () => { const c = App.canvasInfo(); return !!(c && c.segObj); };
  /* segObj 열기 = the segObj interactive mode, a toggle laid over the current tool */
  const objOpen = label => act('open', label, '👁', () => Tools.set('open'), { cur: () => !!st().objMode, desc: _t('켜면 segObj를 눌러 고르고 한 번 더 눌러 엽니다. 다른 곳의 획은 캔버스로 갑니다') });
  const isRoot = () => SB.Net.inst === 'root';
  const session = () => !!(S.info && S.info.session);

  /* ---------------- the menu tree ---------------- */
  function tree() {
    const radius = (id, label, obj, k) => num(id, label, '◎', () => st()[obj][k], v => { st()[obj][k] = v; }, { step: 0.5, min: 0, max: 400 });
    return sub('root', 'sboard', '☰', [
      sub('m-draw', _t('그리기'), '✎', [
        tool('draw', 'draw', '✎', { desc: 'di-radial' }), tool('erase', 'erase', '⌫'), tool('modify', 'modify', '✐'),
        sub('m-brush', _t('브러시 설정'), '◎', [
          radius('b-out', _t('펜 외부 반지름'), 'brush', 'rOut'), radius('b-in', _t('펜 내부 반지름'), 'brush', 'rIn'),
          textp('b-color', _t('펜 색'), '🎨', () => st().brush.color, v => { st().brush.color = v; }, { color: true }),
          act('b-colorSel', _t('펜 색 선택기'), '🎛', () => F().acosmosu(['color'], { title: _t('펜 색'), get: () => st().brush.color, set: v => { st().brush.color = v; } })),
          radius('e-out', _t('지우개 외부 반지름'), 'eraser', 'rOut'), radius('e-in', _t('지우개 내부 반지름'), 'eraser', 'rIn'),
          radius('m-er', _t('modify 지울 반지름'), 'modify', 'rErase'), radius('m-dr', _t('modify 그릴 반지름'), 'modify', 'rDraw'),
        ]),
        sub('m-advas', _t('advas 브러시'), '🖌', () => advas() ? [
          tool('brush', _t('advas 브러시'), '🖌'),
          act('a-acosmosu', _t('통합 선택기 (acosmosu)'), '🎛', () => F().acosmosu(), { desc: _t('브러시 종류, 반지름, 색, scratch 색 조합을 한 곳에서 고릅니다') }),
          choice('a-kind', _t('브러시 종류'), '◐', () => st().advas.kind, v => { st().advas.kind = v; }, () => ['flat', 'scratch', 'soft', 'soft-pastel', 'soft-alpha', 'scribe'].map(k => [k, k])),
          act('a-kindWheel', _t('브러시 종류 휠'), '◑', () => F().acosmosu(['kind'])),
          sub('m-arad', _t('브러시 반지름'), '◎', [
            act('a-rsel', _t('반지름 선택기'), '🎛', () => F().acosmosu(['radius'])),
            choice('a-preset', _t('프리셋'), '①', () => st().advas.r, v => { st().advas.r = v; }, () => [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64].map(n => [n, String(n)])),
            num('a-r', _t('직접 입력 (0.01 단위)'), '±', () => st().advas.r, v => { st().advas.r = Math.round(v * 100) / 100; }, { step: 0.01, min: 0.01, max: 500, steps: [0.01, 0.1, 1, 10] }),
            act('a-tap', _t('점을 찍어 설정'), '•', () => F().radiusPanel('tap')), act('a-circle', _t('원을 그려 설정'), '◯', () => F().radiusPanel('circle')),
            textp('a-fn', _t('반지름 함수 f(r)'), 'ƒ', () => st().advas.rFn, v => { st().advas.rFn = v || 'r'; }),
            choice('a-pick', _t('원 인식값'), '≈', () => st().advas.pick, v => { st().advas.pick = v; }, () => [['min', _t('최솟값')], ['median', _t('중간값')], ['max', _t('최댓값')]]),
          ]),
          textp('a-color', _t('색 (html 색상)'), '🎨', () => st().advas.color, v => { st().advas.color = v; }, { color: true }),
          act('a-colorSel', _t('색 선택기'), '🎛', () => F().acosmosu(['color'])),
          textp('a-colors', _t('scratch 색 목록'), '🌈', () => st().advas.colors, v => { st().advas.colors = v; }),
          act('a-scratchSel', _t('scratch 색 조합 선택기'), '🎛', () => F().acosmosu(['scratch'])),
          act('a-colorScratch', _t('색과 scratch 조합 함께'), '🎛', () => F().acosmosu(['color', 'scratch'])),
          num('a-slope', _t('그라데이션 기울기'), '⟋', () => st().advas.slope, v => { st().advas.slope = v; }, { step: 0.1, min: 0.05, max: 20 }),
          bool('a-shuffle', _t('색 순서 셔플'), '🔀', () => st().advas.shuffle, v => { st().advas.shuffle = v; }),
          num('a-sgrow', _t('scribe 굵어지는 속도'), '↗', () => st().advas.scribeGrow == null ? 1 : st().advas.scribeGrow, v => { st().advas.scribeGrow = v; }, { step: 0.1, min: 0.1, max: 20 }),
          num('a-sshrink', _t('scribe 가늘어지는 속도'), '↘', () => st().advas.scribeShrink == null ? 1 : st().advas.scribeShrink, v => { st().advas.scribeShrink = v; }, { step: 0.1, min: 0.1, max: 20 }),
          num('a-sk', _t('scribe 굵기를 함께 계산할 이웃 조각 수 (k)'), 'k', () => st().advas.scribeK == null ? 42 : st().advas.scribeK, v => { st().advas.scribeK = Math.max(0, Math.round(v)); }, { step: 1, min: 0, max: 64 }),
        ] : [act('a-none', _t('advas 캔버스에서만 쓸 수 있습니다'), 'ⓘ', () => toast(_t('캔버스 메뉴에서 advas로 전환하거나 advas 캔버스를 만드세요')), { wide: true })]),
      ]),
      sub('m-tools', _t('그림 도구'), '📐', [
        tool('lineSrc', 'line src', 'S'), tool('lineDst', 'line dst', 'D'),
        chg('lineDraw', 'line draw', '╱', _t('src 점과 dst 점을 가능한 모든 직선으로 연결합니다'), () => Tools.lineDraw()),
        act('lineClear', 'line buf clear', '⌧', () => Tools.lineClear()),
        bool('autoClear', _t('line draw 후 자동 비우기'), '↺', () => st().autoClearLines, v => { st().autoClearLines = v; }),
        tool('cont', 'continuous line', '〰', { desc: _t('도구 선택을 해제하면 선이 그려집니다') }),
        num('lineR', _t('선 반지름'), '◎', () => st().lineR, v => { st().lineR = v; }, { step: 0.5, min: 0.5, max: 200 }),
        sub('m-shape', _t('도형 (shape)'), '◇', () => Object.entries(root.SBShapes.KINDS).map(([k, K]) =>
          Object.assign(tool('shape:' + k, K.label, K.icon, { desc: K.steps.join(' → ') }), { run: () => { S.shapeKind = k; Tools.set('shape'); toast(K.steps.join(' → ')); }, cur: () => S.tool === 'shape' && S.shapeKind === k }))
          .concat([num('angle', _t('각도'), '∠', () => st().angle, v => { st().angle = v; }, { step: 1, min: 0, max: 360 }),
            choice('angleUnit', _t('각도 단위'), '°', () => st().angleUnit, v => { st().angleUnit = v; }, () => [['deg', _t('육십분법')], ['rad', _t('라디안')]])])),
        tool('text', 'text', 'T'),
        num('textSize', _t('글자 크기'), 'Aa', () => st().text.size, v => { st().text.size = v; }, { step: 2, min: 6, max: 400 }),
        textp('textColor', _t('글자 색'), '🎨', () => st().text.color, v => { st().text.color = v; }, { color: true }),
        act('textColorSel', _t('글자 색 선택기'), '🎛', () => F().acosmosu(['color'], { title: _t('글자 색'), get: () => st().text.color, set: v => { st().text.color = v; } })),
      ]),
      sub('m-cs', _t('캔버스 / 세그먼트'), '▦', [
        sub('m-canvas', _t('캔버스'), '▭', () => [
          sub('m-canvases', _t('캔버스 목록'), '☷', () => S.canvases.map(c => act('open:' + c.id, c.name, c.kind === 'advas' ? '🖌' : '▭', () => App.openCanvas(c.id), { cur: () => S.cid === c.id, value: () => `${c.w}×${c.h}`, wide: true }))),
          chg('canvasNew', 'create canvas', '＋', _t('새 캔버스를 만듭니다 (이름 지정 또는 랜덤 이름)'), () => F().createCanvas('canvas')),
          chg('advasNew', _t('advas 캔버스 만들기'), '🖌', _t('고급 브러시를 쓰는 advas 캔버스를 만듭니다'), () => F().createCanvas('advas')),
          chg('canvasRename', 'rename canvas', '✎', _t('현재 캔버스 이름을 바꿉니다'), () => F().renameCanvas()),
          Object.assign(textp('canvasBg', _t('배경색 (advas)'), '🎨', () => (S.doc && S.doc.bg) || '#ffffff', v => { F().setBackground(v).catch(e => toast(e.message)); }, { color: true }), { when: advas }),
          sub('m-csize', 'resize canvas', '⤢', [
            num('cw', _t('너비'), '↔', () => F().csize().w, v => { F().csize().w = Math.max(1, Math.round(v)); }, { step: 10, min: 1, steps: [1, 10, 100] }),
            num('ch', _t('높이'), '↕', () => F().csize().h, v => { F().csize().h = Math.max(1, Math.round(v)); }, { step: 10, min: 1, steps: [1, 10, 100] }),
            chg('csizeApply', _t('크기 적용'), '✓', _t('캔버스 크기를 바꿉니다 (히스토리에 기록)'), () => F().resizeCanvas(), { wide: true }),
          ]),
          chg('migrate', 'continue in a new canvas', '⇥', _t('최신 상태를 새 캔버스에 압축 스냅샷으로 복제해 계속합니다'), () => F().migrate()),
          chg('toAdvas', _t('advas로 전환'), '🖌', _t('현재 캔버스를 advas 캔버스로 전환한 새 캔버스를 만듭니다'), () => F().migrate('advas'), { when: () => !advas() }),
          chg('canvasSnippet', 'canvas to snippet', '✂', _t('모든 세그먼트를 임시로 합쳐 스니펫으로 저장합니다'), () => F().canvasToSnippet()),
          chg('canvasDel', 'remove canvas', '🗑', _t('현재 캔버스를 삭제합니다 (sys/destructive)'), () => F().removeCanvas()),
          act('explorer', _t('히스토리 탐색기'), '⏱', () => F().explorer()),
          chg('srcGC', _t('세그먼트 원본 정리 (GC)'), '🧹', _t('어떤 참조도 남지 않은 세그먼트 원본을 서버에서 지웁니다'), () => F().sourceGC()),
        ]),
        sub('m-seg', _t('세그먼트'), '▣', [
          tool('select', 'select', '☝'), tool('selectAdd', 'select add', '☝＋'), act('unselect', 'unselect segment', '✕', () => App.unselect()),
          bool('selShown', _t('select add 선택 표시'), '◻', () => st().selectAddShown, v => { st().selectAddShown = v; }),
          chg('segNew', 'create segment', '＋', _t('좌측 상단, 우측 하단을 찍어 빈 세그먼트를 만듭니다'), () => F().segCreate()),
          chg('segDel', 'remove segment', '🗑', _t('선택한 세그먼트를 지웁니다'), () => F().segRemove()),
          chg('segResize', 'resize segment', '⤡', _t('새 우측 하단을 찍습니다 (좌측 상단 기준, 줄이면 잘림)'), () => F().segResize()),
          chg('segPos', 'set segment position', '✥', _t('새 좌측 상단을 찍습니다'), () => F().segMove()),
          chg('segDup', 'duplicate segment', '⧉', _t('복제할 위치(좌측 상단)를 찍습니다'), () => F().segDup()),
          chg('segMerge', 'merge segments', '⊕', _t('선택한 세그먼트들을 첫 번째 선택에 합칩니다'), () => F().segMerge()),
          chg('segSub', 'subtract segments', '⊖', _t('첫 번째 선택에서 나머지와 겹치는 부분을 지웁니다'), () => F().segSubtract()),
          chg('segTop', 'put segment on top', '⤒', _t('맨 위로 (segObj는 늘 래스터 위, segObj끼리 순서만 바뀜)'), () => F().segOrder('top')), chg('segBottom', 'put segment on bottom', '⤓', _t('맨 아래로 (segObj는 늘 래스터 위, segObj끼리 순서만 바뀜)'), () => F().segOrder('bottom')),
          chg('segSnip', 'save segment as snippet', '✂', _t('선택한 세그먼트를 스니펫으로 저장합니다'), () => F().segToSnippet()),
          chg('snipLoad', 'load snippet as segment', '📥', _t('스니펫을 골라 위치를 찍습니다'), () => F().snippetLoad()),
        ]),
        sub('m-dyn', 'segment dynamics', '⚙', [
          bool('dynOn', _t('segment dynamics'), '⚙', () => st().dyn.enabled, v => { st().dyn.enabled = v; }),
          bool('defOn', 'default segment', '◼', () => st().dyn.defaultOn, v => { st().dyn.defaultOn = v; }),
          chg('defDetach', 'detach default segment', '⇱', _t('기본 세그먼트를 일반 세그먼트로 바꾸고 새로 만듭니다'), () => F().defaultDetach()),
          chg('defClear', 'clear default segment', '⌧', _t('기본 세그먼트를 지우고 새로 만듭니다'), () => F().defaultClear()),
          chg('mergeAll', 'merge all into default segment', '⊕', _t('모든 일반 세그먼트를 기본 세그먼트에 합칩니다'), () => F().mergeIntoDefault(false)),
          chg('mergeSmall', 'merge small segments', '⊕·', _t('지정한 크기 이하의 세그먼트만 합칩니다'), () => F().mergeIntoDefault(true)),
          num('smallLim', _t('작은 세그먼트 기준 (px)'), '▫', () => st().dyn.small, v => { st().dyn.small = v; }, { step: 8, min: 1 }),
          chg('capture', 'capture into a new segment', '⧈', _t('첫 선택(마스크)과 겹치는 나머지 선택의 내용을 새 세그먼트로 분리합니다'), () => F().capture()),
          chg('extract', 'extract segment', '⬚', _t('좌측 상단/우측 하단으로 고른 영역을 새 세그먼트로 떼어냅니다'), () => F().extract()),
        ]),
        sub('m-virtual', _t('가상 세그먼트'), '👻', [
          bool('vMode', _t('가상 세그먼트로 그리기'), '👻', () => st().virtualMode, v => { st().virtualMode = v; }),
          chg('vToCommon', _t('일반 세그먼트로 전환'), '⇪', _t('선택한 가상 세그먼트를 새 일반 세그먼트로 만듭니다'), () => F().virtualToCommon()),
          chg('vDel', _t('가상 세그먼트 지우기'), '🗑', _t('선택한 가상 세그먼트를 지웁니다'), () => F().segRemove()),
          act('vExplorer', _t('가상 히스토리 탐색'), '⏱', () => F().explorer('virtual')),
        ]),
        sub('m-snip', _t('스니펫'), '✂', () => F().snippetMenu()),
        sub('m-obj', 'segObj', '📦', () => segObjOn() ? [
          chg('objNew', _t('segObj 만들기'), '✚', _t('형식을 고르고, 원하면 올릴 파일도 고릅니다. 파일이 없으면 빈 segObj가 됩니다'), () => F().objCreate()),
          objOpen(_t('segObj 열기')),
          chg('objUp', _t('파일 올리기'), '⬆', _t('파일을 고른 뒤 위치를 찍습니다. 문서는 텍스트 segObj와 cached segObj 중 고르고, 용량 초과 시 cached segObj'), () => F().objUpload()),
          chg('plcNew', _t('새 plc (Penless Canvas)'), '🗂', _t('피드형 segObj를 만듭니다'), () => F().plcNew()),
          act('vobjList', _t('cached segObj 목록'), '📦', () => F().vobjList()),
        ] : [act('objNone', _t('segObj가 켜진 캔버스에서만 쓸 수 있습니다'), 'ⓘ', () => toast(_t('캔버스를 만들 때 segObj 지원을 켜세요')), { wide: true }), objOpen(_t('첨부 열기'))]),
      ]),
      sub('m-vp', _t('뷰포트'), '🔍', [
        sub('m-vpm', 'viewport', '⬚', [
          choice('zoomView', _t('확대 표시'), '▦', () => st().zoomView || 'smooth', v => { st().zoomView = v; App.render(); }, () => [['smooth', _t('부드럽게')], ['pixel', _t('픽셀 그대로')], ['aa', _t('smooth viewport (가장자리 AA)')]]),
          Object.assign(num('aaDist', _t('AA 적용 거리 (화면 픽셀)'), '↔', () => st().aaDist == null ? 1 : st().aaDist, v => { st().aaDist = Math.max(0.25, Math.round(v * 100) / 100); App.render(); }, { step: 0.25, min: 0.25, max: 64, steps: [0.25, 1, 4] }), { when: () => st().zoomView === 'aa' }),
          num('vpw', _t('뷰포트 너비'), '↔', () => F().vpSize().w, v => { F().vpSize().w = Math.max(8, Math.round(v)); F().vpDraft(); }, { step: st().vpStep, min: 8, steps: [10, 40, 100] }),
          num('vph', _t('뷰포트 높이'), '↕', () => F().vpSize().h, v => { F().vpSize().h = Math.max(8, Math.round(v)); F().vpDraft(); }, { step: st().vpStep, min: 8, steps: [10, 40, 100] }),
          act('vpOn', 'enable viewport', '⊕', () => F().vpEnable()), act('vpPos', 'set viewport position', '✥', () => F().vpEnable(true)),
          act('vpResize', 'resize viewport', '⤢', () => F().vpResize()), act('vpOff', 'disable viewport', '⊖', () => F().vpDisable()),
        ]),
        sub('m-avp', 'auto viewport', '⚡', [
          act('avpCreate', 'create viewport', '⊕', () => F().autovp('create')),
          act('avpL', _t('← 스크롤'), '←', () => F().autovp('scroll', -1, 0)), act('avpR', _t('→ 스크롤'), '→', () => F().autovp('scroll', 1, 0)),
          act('avpU', _t('↑ 스크롤'), '↑', () => F().autovp('scroll', 0, -1)), act('avpD', _t('↓ 스크롤'), '↓', () => F().autovp('scroll', 0, 1)),
          choice('avpK', _t('스크롤 단위 1/K'), 'K', () => st().autovp.ks || 2, v => { st().autovp.ks = v; }, () => [2, 4, 8].map(k => [k, '1/' + k])),
          choice('avpKx', _t('가로 스케일 1/K'), '↔', () => st().autovp.kx, v => { st().autovp.kx = v; }, () => [1, 2, 4, 8, 16, 32, 64].map(k => [k, '1/' + k])),
          choice('avpKy', _t('세로 스케일 1/K'), '↕', () => st().autovp.ky, v => { st().autovp.ky = v; }, () => [1, 2, 4, 8, 16, 32, 64].map(k => [k, '1/' + k])),
          act('avpResize', 'resize viewport', '⤢', () => F().autovp('resize')), act('avpModify', 'modify viewport geometry', '⤡', () => F().autovp('modify')),
          choice('avpAnchor', 'set anchor point', '⚓', () => st().autovp.anchor, v => { st().autovp.anchor = v; }, () => [['tl', _t('위 왼쪽')], ['tr', _t('위 오른쪽')], ['bl', _t('아래 왼쪽')], ['br', _t('아래 오른쪽')]]),
          act('vpOff2', 'disable viewport', '⊖', () => F().vpDisable()),
        ]),
      ]),
      sub('m-x', _t('교환'), '⇄', [
        chg('expCanvas', _t('캔버스 내보내기'), '⬇', _t('skbd / sbml / png / jpeg / webp / pdf'), () => F().exportCanvas()),
        chg('expSeg', _t('세그먼트 내보내기'), '⬇▣', _t('선택한 세그먼트를 내보냅니다'), () => F().exportSegment()),
        chg('expSnip', _t('스니펫 내보내기'), '⬇✂', _t('스니펫을 골라 내보냅니다'), () => F().exportSnippet()),
        choice('exportScale', _t('이미지 내보내기 배율 (smooth viewport AA)'), '×', () => st().exportScale || 2, v => { st().exportScale = v; }, () => [1, 2, 3, 4, 6, 8].map(k => [k, k + '×'])),
        chg('import', _t('가져오기'), '⬆', _t('skbd/sbml 캔버스·스니펫, 그 밖의 파일은 attachment 세그먼트'), () => F().importFile()),
        choice('storage', _t('데이터 저장 방식'), '💾', () => st().storage, v => { st().storage = v; F().storageChanged(); }, () => [['cache', 'cache-oriented'], ['file', 'file-oriented']]),
        act('saveClient', _t('저장 (클라이언트 sbml)'), '💾', () => F().saveClientFile()),
        act('loadClient', _t('클라이언트 데이터 불러오기'), '📂', () => F().loadClientFile()),
      ]),
      sub('m-calc', _t('계산'), '∑', [
        act('calc', _t('공학 계산기'), '🧮', () => F().calculator()),
        act('graph', _t('그래프'), '📈', () => F().graph()),
      ]),
      sub('m-set', _t('설정'), '⚙', () => [
        choice('variant', _t('입력단 유형'), '▤', () => App.variant(), v => { F().setVariant(v); }, () => ['integrated', 'synced', 'local-cached', 'dedicated'].map(k => [k, k])),
        sub('m-theme', _t('색 테마'), '🎨', () => F().themeMenu()),
        sub('m-inst', _t('인스턴스'), '🍱', () => F().instanceMenu()),
        bool('autoFlip', _t('커밋 후 자동 플립 (출력단)'), '⟳', () => !!(S.info && S.info.autoFlip), v => F().setAutoFlip(v), { when: isRoot }),
        sub('m-admin', _t('루트 관리'), '👑', () => F().adminMenu(), { when: isRoot }),
        sub('m-sec', _t('보안'), '🛡', () => F().securityMenu(), { when: isRoot }),
        sub('m-session', 'skbd-session', '🏛', () => F().sessionMenu(), { when: () => isRoot() || session() }),
        sub('m-pirlma', 'pirlma', '∞', () => F().pirlmaMenu(), { when: () => isRoot() || F().pirlmaOn(), desc: _t('확장 모듈: 실험용 자체 인공지능') }),
        act('logout', _t('로그아웃'), '⎋', () => F().logout()),
      ]),
      act('undo', _t('실행 취소'), '↶', () => App.undo()), act('redo', _t('다시 실행'), '↷', () => App.redo()),
    ]);
  }
  UI.tree = tree;

  /* ---------------- the menu engine ---------------- */
  /* A list menu for an input end with no screen of its own to look at: every entry is a wide horizontal rectangle (icon,
     label, value at the right end). A group is a dropdown: its anchor entry folds and unfolds, and when unfolded its
     entries come right under it, in the same panel, indented one step (groups inside groups the same way). The top and
     bottom margins of the panel scroll the list. M.stack is the panel's root: [top menu] (home) or [top menu, group]
     (a top-level group picked on the left bar); M.open lists the unfolded dropdowns, newest last. */
  const M = { stack: [], open: [], zoom: null, param: null, scroll: 0 };
  const itemsOf = n => (typeof n.items === 'function' ? n.items() : n.items || []).filter(x => !x.when || x.when());
  const registry = new Map();
  function register(n) { if (!n || registry.has(n.id)) return; registry.set(n.id, n); if (Array.isArray(n.items)) n.items.forEach(register); }
  UI.fn = id => registry.get(id);
  function current() { if (!M.stack.length) { const t = tree(); register(t); M.stack = [t]; } return M.stack[M.stack.length - 1]; }
  function container() {
    const side = ['local-cached', 'dedicated'].includes(App.variant());
    return document.getElementById(side ? 'side' : 'menuPop');
  }
  UI.toggleMenu = function (on) {
    const pop = document.getElementById('menuPop');
    pop.classList.toggle('hidden', on == null ? !pop.classList.contains('hidden') : !on);
    UI.refresh();
  };
  UI.layout = function () {
    const side = ['local-cached', 'dedicated'].includes(App.variant());
    document.getElementById('side').classList.toggle('hidden', !side);
    if (side) document.getElementById('menuPop').classList.add('hidden');
    document.getElementById('bMenu').classList.toggle('hidden', side);
    App.resize();
  };
  const isOpen = n => M.open.includes(n.id);
  /** a dropdown anchor pressed: unfold it (its entries under it), or fold it and every dropdown inside it */
  UI.toggleOpen = function (n, on) {
    const was = isOpen(n);
    if (on === undefined ? was : !on) { const inside = new Set(flatten(itemsOf(n), 1).map(x => x.n.id)); M.open = M.open.filter(id => id !== n.id && !inside.has(id)); }
    else if (!was) { M.open.push(n.id); register(n); }
    M.zoom = null; UI.refresh();
  };
  /** the panel's entries in order: { n, depth }, a dropdown's entries right after it when it is unfolded */
  function flatten(items, depth) {
    const out = [];
    for (const n of items) {
      out.push({ n, depth });
      if (n.kind === 'sub' && isOpen(n)) { let kids = []; try { kids = itemsOf(n); } catch (e) { kids = []; } out.push(...flatten(kids, depth + 1)); }
    }
    return out;
  }
  UI.entries = () => flatten(itemsOf(current()), 0).map(e => ({ id: e.n.id, label: e.n.label, kind: e.n.kind, depth: e.depth, open: e.n.kind === 'sub' ? isOpen(e.n) : undefined }));
  function choose(n) {
    if (n.kind === 'sub') return UI.toggleOpen(n);
    if (n.kind === 'param') { M.param = n; return UI.refresh(); }
    if (n.kind === 'change' && M.zoom !== n) { M.zoom = n; return UI.refresh(); }
    M.zoom = null;
    run(n);
  }
  function run(n) {
    try {
      const area = M.stack.map(x => x.id).find(id => AREA_OF[id]);
      if (area) UI.used(AREA_OF[area], n.id);
      const r = n.run && n.run();
      if (r && r.catch) r.catch(e => toast(e.message)).then(() => UI.refresh());
    } catch (e) { toast(e.message); }
    if (n.kind === 'tool' && !['local-cached', 'dedicated'].includes(App.variant())) UI.toggleMenu(false);
    UI.refresh();
  }
  const AREA_OF = { 'm-draw': 'draw', 'm-tools': 'tools', 'm-cs': 'segment', 'm-vp': 'viewport', 'm-x': 'exchange', 'm-calc': 'calc' };
  /** one entry: a wide rectangle; a dropdown anchor shows ▸ (folded) or ▾ (unfolded) */
  function entry(n, depth, cur) {
    const sub = n.kind === 'sub';
    let v = ''; try { v = n.value ? n.value() : ''; } catch (e) { v = ''; }
    const t = h('div', { class: 'entry' + (sub ? ' anchor' : '') + (sub && isOpen(n) ? ' open' : '') + (cur ? ' cur' : '') + (n.kind === 'change' ? ' act' : ''), style: depth ? `margin-left:${Math.min(depth, 4) * 16}px` : null },
      h('span', { class: 'ic' }, n.icon || '•'), h('span', { class: 'lb' }, n.label), v ? h('span', { class: 'v' }, v) : null,
      sub ? h('span', { class: 'dd' }, isOpen(n) ? '▾' : '▸') : null);
    t.addEventListener('click', e => { e.stopPropagation(); choose(n); });
    return t;
  }
  function paramView(n) {
    const p = n.param, box = h('div', { class: 'param' });
    const back = () => { M.param = null; UI.refresh(); };
    const big = h('div', { class: 'big' }, fmtParam(p));
    box.append(h('div', { class: 'row' }, h('b', null, n.label)), big);
    if (p.type === 'num') {
      const steps = p.steps || [p.step, p.step * 10];
      const set = v => { v = Math.max(p.min, Math.min(p.max, +(+v).toFixed(4))); p.set(v); big.textContent = fmtParam(p); };
      for (const s of steps) box.append(h('div', { class: 'row' }, h('button', { onclick: () => set(+p.get() - s) }, '− ' + s), h('button', { onclick: () => set(+p.get() + s) }, '+ ' + s)));
      box.append(h('button', { onclick: async () => { const v = await SB.dialog.askText(n.label, String(p.get()), { type: 'text' }); if (v != null && isFinite(+v)) set(+v); } }, _t('직접 입력')));
    } else if (p.type === 'bool') {
      box.append(h('div', { class: 'row' }, h('button', { class: p.get() ? 'on' : '', onclick: () => { p.set(true); UI.refresh(); } }, _t('켬')), h('button', { class: !p.get() ? 'on' : '', onclick: () => { p.set(false); UI.refresh(); } }, _t('끔'))));
    } else if (p.type === 'choice') {
      const g = h('div', { class: 'list' });
      for (const [v, label] of p.choices()) g.append(h('div', { class: 'entry' + (p.get() === v ? ' cur' : ''), onclick: () => { p.set(v); UI.refresh(); } }, h('span', { class: 'lb' }, label)));
      box.append(g);
    } else {
      box.append(h('button', { onclick: async () => { const v = await SB.dialog.askText(n.label, p.get() || ''); if (v != null) { p.set(v.trim()); UI.refresh(); } } }, _t('바꾸기')));
      if (p.color) { const c = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(p.get()) ? p.get() : '#000000' }); c.addEventListener('change', () => { p.set(c.value); big.textContent = c.value; }); box.append(c); }
    }
    box.append(h('button', { onclick: back }, _t('◀ 돌아가기')));
    return box;
  }
  UI.refresh = function () {
    const el = container(); if (!el) return;
    if (el.id === 'menuPop' && el.classList.contains('hidden')) { UI.quiver(); UI.status(); return; }
    const n = current();
    const menu = h('div', { class: 'menu' });
    // the left screen-edge bar already holds home, back and the top-level groups right beside the panel, so the panel
    // keeps its own navigation bar only where there is no such bar
    el.replaceChildren(h('div', { class: 'menuwrap' }, document.getElementById('leftbar') ? null : navBar(), menu));
    menu.append(h('div', { class: 'crumb' },
      UI.canBack() ? h('button', { onclick: () => UI.back() }, '◀') : null,
      h('b', null, M.stack.map(x => x.label).join(' › ') + (M.param ? ' › ' + M.param.label : '')),
      el.id === 'menuPop' ? h('button', { onclick: () => UI.toggleMenu(false) }, '✕') : null));
    if (M.param) { menu.append(paramView(M.param)); UI.quiver(); UI.status(); return; }
    const area = h('div', { class: 'area' });
    const list = h('div', { class: 'list' });
    for (const { n: it, depth } of flatten(itemsOf(n), 0)) { let cur = false; try { cur = !!(it.cur && it.cur()); } catch (e) { cur = false; } list.append(entry(it, depth, cur)); }
    // the margins above and below the list scroll it (a page less a little, so an entry stays in view)
    const scrollBy = d => { const step = Math.max(40, (list.clientHeight || 0) * 0.8); list.scrollTop = Math.max(0, (list.scrollTop || 0) + d * step); M.scroll = list.scrollTop; marks(); };
    const up = h('div', { class: 'scroll', title: _t('위로 스크롤'), onclick: () => scrollBy(-1) }), down = h('div', { class: 'scroll', title: _t('아래로 스크롤'), onclick: () => scrollBy(1) });
    const marks = () => {
      const top = (list.scrollTop || 0) > 0, more = (list.scrollTop || 0) + (list.clientHeight || 0) < (list.scrollHeight || 0) - 1;
      up.className = 'scroll' + (top ? ' live' : ''); up.textContent = top ? '▲' : '';
      down.className = 'scroll' + (more ? ' live' : ''); down.textContent = more ? '▼' : '';
    };
    list.addEventListener('scroll', () => { M.scroll = list.scrollTop; marks(); });
    area.append(up, list, down);
    if (M.zoom) {
      const z = M.zoom, zt = h('div', { class: 'entry big' }, h('span', { class: 'ic' }, z.icon || '•'), h('span', { class: 'lb' }, z.label, h('small', null, z.desc || ''), h('small', null, _t('한 번 더 누르면 실행'))));
      zt.addEventListener('click', e => { e.stopPropagation(); M.zoom = null; run(z); });
      area.append(h('div', { class: 'zoom', onclick: () => { M.zoom = null; UI.refresh(); } }, zt));
    }
    menu.append(area);
    list.scrollTop = M.scroll || 0; // the list keeps its place when it is drawn again (an entry pressed, a dropdown opened)
    setTimeout(() => { list.scrollTop = M.scroll || 0; marks(); }, 0);
    marks();
    UI.quiver(); UI.status();
  };
  /* the vertical navigation bar on the menu's left: home (the top menu), back, then the top-level groups; the group the
     menu is in is marked. Moving between menus runs at once (no enlarged confirmation). */
  function navBar() {
    const top = M.stack[0], groups = itemsOf(top).filter(x => x.kind === 'sub'), inGroup = M.stack[1] && M.stack[1].id;
    const go = stack => { M.stack = stack; M.open = []; M.scroll = 0; M.zoom = null; M.param = null; stack.forEach(register); UI.refresh(); };
    const btn = (icon, title, cur, fn, off) => h('button', { class: 'nav' + (cur ? ' on' : ''), title, disabled: off ? true : null, onclick: e => { e.stopPropagation(); fn(); } }, h('span', { class: 'ic' }, icon), h('span', { class: 'lb' }, title));
    return h('div', { class: 'menunav' },
      btn('⌂', _t('처음'), M.stack.length === 1 && !M.param, () => go([top])),
      btn('◀', _t('뒤로'), false, () => UI.back(), !UI.canBack()),
      h('div', { class: 'sep' }),
      groups.map(gp => btn(gp.icon || '•', gp.label, inGroup === gp.id, () => go([top, gp]))));
  }
  /* 뒤로: out of a parameter screen, else up to the previous menu. Shared by the menu's own navigation bar and the
     left screen-edge bar; from that bar a closed popup menu opens at the menu it went back to. */
  /* 뒤로: out of a parameter screen; else the dropdown unfolded last folds; else up from a group to home */
  UI.canBack = () => !!M.param || M.open.length > 0 || M.stack.length > 1;
  UI.back = function () {
    if (!UI.canBack()) return;
    M.zoom = null;
    if (M.param) M.param = null;
    else if (M.open.length) M.open = M.open.slice(0, -1);
    else { M.stack = M.stack.slice(0, -1); M.scroll = 0; M.stack.forEach(register); }
    const pop = container().id === 'menuPop', el = document.getElementById('menuPop');
    if (pop && el && el.classList.contains('hidden')) UI.toggleMenu(true); else UI.refresh();
  };
  UI.reset = () => { M.stack = []; M.open = []; M.scroll = 0; M.zoom = null; M.param = null; registry.clear(); };

  /* ---------------- quiver: quick function history ---------------- */
  const AREAS = [['draw', _t('그림')], ['tools', _t('그림 도구')], ['segment', _t('캔버스/세그먼트')], ['viewport', _t('뷰포트')], ['exchange', _t('교환')], ['calc', _t('계산')]];
  let qOpen = false;
  UI.used = function (area, id) { st().quiverLast[area] = id; st().quiverCur = id; App.save(); };
  function fnLabel(id) { if (!id) return null; current(); const n = registry.get(id) || findDeep(id); return n ? (n.icon ? n.icon + ' ' : '') + n.label : null; }
  function findDeep(id) { // dynamic menus: look once through the whole tree
    const walk = n => { if (n.id === id) return n; for (const c of (typeof n.items === 'function' ? safe(n.items) : n.items || [])) { const r = walk(c); if (r) return r; } return null; };
    const r = walk(tree()); if (r) registry.set(id, r); return r;
  }
  const safe = f => { try { return f() || []; } catch (e) { return []; } };
  function runId(id) { const n = registry.get(id) || findDeep(id); if (!n) return; if (n.kind === 'sub' || n.kind === 'param') { UI.openAt(n); return; } run(n); }
  /** the menus from the top menu down to the one holding id (and to id itself), or null */
  function pathTo(top, id) {
    const walk = (n, path) => { if (n.id === id) return path.concat(n); if (n.kind !== 'sub') return null; let kids; try { kids = itemsOf(n); } catch (e) { kids = []; } for (const c of kids) { const r = walk(c, path.concat(n)); if (r) return r; } return null; };
    return walk(top, []);
  }
  UI.openAt = function (n) {
    if (container().id === 'menuPop') UI.toggleMenu(true);
    current(); const top = M.stack[0], path = pathTo(top, n.id) || [top, n];
    // the panel's root is the top-level group on the way; the dropdowns below it, down to n, unfold (뒤로 folds them again)
    const menus = (n.kind === 'sub' ? path : path.slice(0, -1)).slice(1);
    M.stack = menus.length ? [top, menus[0]] : [top];
    M.open = menus.slice(1).map(x => x.id);
    M.stack.forEach(register); menus.forEach(register); M.scroll = 0; M.zoom = null; M.param = n.kind === 'param' ? n : null; UI.refresh();
  };
  /* the screen-edge bars: on the left, a vertical menu button bar (menu home, back, then each top-level group); the menu
     it picks opens as a vertical panel right beside it (the menu panel, or the side screen in local-cached / dedicated,
     which sits there too); along the bottom, a horizontal tool bar for the tools used most:
     draw, erase, the advas brush (advas canvases only), open segObj and the virtual segment toggle; its last button
     (펼치기) unfolds a 6 x 2 grid under it: a select / unselect cycle button, set segment position, the auto viewport
     scroll (four ways), the eraser radius - / + / STEP and the pen or advas brush radius - / + / STEP (STEP: the
     buttons' step, a number; p or a picks the pen or the advas brush) */
  UI.openGroup = function (id) {
    current(); const top = M.stack[0], g = itemsOf(top).find(x => x.id === id); if (!g) return; // the top-level groups, from any depth
    const pop = container().id === 'menuPop', open = pop && !document.getElementById('menuPop').classList.contains('hidden');
    if (open && M.stack[1] && M.stack[1].id === id && !M.param) { UI.toggleMenu(false); return; } // its own button again: closes the popup
    M.stack = [top, g]; M.open = []; M.scroll = 0; M.zoom = null; M.param = null; register(g);
    if (pop) UI.toggleMenu(true); else UI.refresh();
  };
  const barBtn = (icon, label, on, fn, title, off) => h('button', { class: on ? 'on' : '', title: title || label, disabled: off ? true : null, onclick: e => { e.stopPropagation(); fn(); } }, h('span', { class: 'ic' }, icon), h('span', { class: 'lb' }, label));
  /* the unfolded bar's radius buttons: a step for each (the STEP fields), and which radius the pen buttons change */
  const steps = () => Object.assign({ erase: 1, pen: 1, target: 'p' }, st().barSteps || {});
  const clampR = v => Math.min(400, Math.max(0.5, Math.round(v * 100) / 100));
  /** what: 'erase' or 'pen'; dir: +1 or -1. The outer radius moves by the step (an inner radius never past it) */
  UI.radiusStep = function (what, dir) {
    const s = steps(), d = dir * (what === 'erase' ? s.erase : s.pen);
    const ring = o => { o.rOut = clampR((+o.rOut || 0) + d); if (+o.rIn > o.rOut) o.rIn = o.rOut; };
    if (what === 'erase') ring(st().eraser);
    else if (s.target === 'a') st().advas.r = SB.Acosmosu ? SB.Acosmosu.clampR((+st().advas.r || 0) + d) : Math.max(0.01, Math.round(((+st().advas.r || 0) + d) * 100) / 100);
    else ring(st().brush);
    save(); UI.bars();
  };
  /** a STEP field's text: a number (> 0) is the step; in the pen field, p or a picks the pen or the advas brush */
  UI.stepInput = function (what, text) {
    const s = steps(), t = String(text == null ? '' : text).trim();
    if (what === 'pen' && /^[pa]$/i.test(t)) s.target = t.toLowerCase();
    else { const v = parseFloat(t); if (!(isFinite(v) && v > 0) || !/^[+]?[\d.]+$/.test(t)) return false; s[what] = Math.round(v * 100) / 100; }
    st().barSteps = s; save(); UI.bars();
    return true;
  };
  /** the select / unselect cycle: first (or after unselect) select, then select add, then unselect (back to the tool
      used before select) */
  UI.selectCycle = function () {
    if (S.tool === 'select') Tools.set('selectAdd');
    else if (S.tool === 'selectAdd') { App.unselect(); const back = S.preSelTool; Tools.set(back && !/^select/.test(back) && back !== 'shape' ? back : 'draw'); }
    else { S.preSelTool = S.tool; Tools.set('select'); }
    UI.bars();
  };
  function moreGrid() {
    const s = steps(), pen = s.target === 'a' ? ['advas', st().advas.r] : [_t('펜'), st().brush.rOut];
    const stepIn = (what, title) => {
      const i = h('input', { class: 'stepIn', inputmode: 'text', placeholder: 'STEP', title, value: String(s[what]) });
      i.addEventListener('change', () => { if (!UI.stepInput(what, i.value)) { toast(what === 'pen' ? _t('STEP은 0보다 큰 수, 또는 p(펜)나 a(advas 브러시)입니다') : _t('STEP은 0보다 큰 수입니다')); i.value = String(steps()[what]); } });
      i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } });
      return h('label', { class: 'stepcell' }, h('span', { class: 'lb' }, what === 'pen' ? 'STEP · ' + pen[0] : 'STEP · ' + _t('지우개')), i);
    };
    const vp = (icon, label, dx, dy) => barBtn(icon, label, false, () => F().autovp('scroll', dx, dy), _t('auto viewport {0}', label));
    return h('div', { class: 'tbx' },
      S.tool === 'select' ? barBtn('☝', 'select', true, UI.selectCycle, _t('select: 한 번 더 누르면 select add'))
        : S.tool === 'selectAdd' ? barBtn('☝＋', 'select add', true, UI.selectCycle, _t('select add: 한 번 더 누르면 unselect'))
          : barBtn('✕', 'unselect', false, UI.selectCycle, _t('누르면 select → select add → unselect 순서로 바뀝니다')),
      barBtn('✥', _t('위치'), false, () => { F().segMove().catch(e => toast(e.message)); }, _t('set segment position: 선택한 세그먼트의 새 좌측 상단을 찍습니다')),
      vp('←', _t('왼쪽'), -1, 0), vp('→', _t('오른쪽'), 1, 0), vp('↑', _t('위'), 0, -1), vp('↓', _t('아래'), 0, 1),
      barBtn('−', _t('지우개 {0}', st().eraser.rOut), false, () => UI.radiusStep('erase', -1), _t('지우개 반지름을 STEP만큼 줄입니다')),
      barBtn('+', _t('지우개 {0}', st().eraser.rOut), false, () => UI.radiusStep('erase', 1), _t('지우개 반지름을 STEP만큼 늘립니다')),
      stepIn('erase', _t('지우개 반지름 STEP (숫자)')),
      barBtn('−', pen[0] + ' ' + pen[1], false, () => UI.radiusStep('pen', -1), _t('{0} 반지름을 STEP만큼 줄입니다', pen[0])),
      barBtn('+', pen[0] + ' ' + pen[1], false, () => UI.radiusStep('pen', 1), _t('{0} 반지름을 STEP만큼 늘립니다', pen[0])),
      stepIn('pen', _t('펜/advas 브러시 반지름 STEP: 숫자, 또는 p(펜) / a(advas 브러시)로 대상 바꾸기')));
  }
  UI.bars = function () {
    const left = document.getElementById('leftbar'), bottom = document.getElementById('toolbar');
    const ae = document.activeElement, typing = !!(ae && ae.classList && ae.classList.contains && ae.classList.contains('stepIn'));
    if (left) {
      current(); const top = M.stack[0], pop = container().id === 'menuPop', open = !pop || !document.getElementById('menuPop').classList.contains('hidden');
      fill(left,
        barBtn('⌂', _t('메뉴 홈'), open && M.stack.length === 1 && !M.param, () => {
          const home = open && M.stack.length === 1 && !M.param;
          M.stack = [top]; M.open = []; M.scroll = 0; M.param = null; M.zoom = null;
          if (pop) UI.toggleMenu(!home); else UI.refresh(); // the panel: home again closes it; the side screen stays
        }),
        barBtn('◀', _t('뒤로'), false, () => UI.back(), _t('이전 메뉴로 돌아가기'), !UI.canBack()),
        h('div', { class: 'sep' }),
        itemsOf(top).filter(x => x.kind === 'sub').map(g => barBtn(g.icon || '•', g.label, open && M.stack[1] && M.stack[1].id === g.id, () => UI.openGroup(g.id))));
    }
    if (bottom && !typing) { // (not while a STEP field is being typed in: redrawing would drop it)
      const t = id => () => { Tools.set(id); UI.used(Tools.AREA[id], id); };
      const more = !!st().barOpen;
      fill(bottom, h('div', { class: 'tbrow' },
        barBtn('✎', _t('그리기'), S.tool === 'draw' && !S.pick, t('draw')),
        barBtn('⌫', _t('지우개'), S.tool === 'erase' && !S.pick, t('erase')),
        advas() ? barBtn('🖌', _t('advas 브러시'), S.tool === 'brush' && !S.pick, t('brush')) : null,
        barBtn('👁', _t('segObj 열기'), !!st().objMode, () => Tools.set('open'), _t('segObj 인터랙티브 모드 켜기/끄기')),
        barBtn('👻', _t('가상 세그먼트'), !!st().virtualMode, () => { st().virtualMode = !st().virtualMode; App.save(); UI.refresh(); toast(st().virtualMode ? _t('가상 세그먼트로 그립니다') : _t('일반 세그먼트로 그립니다')); }, _t('가상 세그먼트로 그리기 켜기/끄기')),
        barBtn(more ? '▴' : '▾', more ? _t('접기') : _t('펼치기'), more, () => { st().barOpen = !st().barOpen; App.save(); UI.bars(); }, _t('아래로 펼치기: 추가 버튼 6열 2행'))),
        more ? moreGrid() : null);
    }
  };
  UI.quiver = function () {
    UI.bars();
    const q = document.getElementById('quiver'); if (!q) return;
    const cur = st().quiverCur || S.tool;
    const curLabel = S.pick ? '📍 ' + S.pick.label + ` (${S.pick.pts.length}/${S.pick.n})` : fnLabel(cur) || cur;
    const exp = () => h('button', { class: qOpen ? 'on' : '', onclick: () => { qOpen = !qOpen; UI.quiver(); } }, qOpen ? '▾' : '▴');
    q.replaceChildren(exp(), h('button', { class: 'cur', onclick: () => { if (S.pick) { S.pick = null; App.render(); UI.quiver(); } else runId(cur); } }, S.pick ? curLabel + '  ✕' : curLabel), exp());
    let panel = document.getElementById('quiverPanel');
    if (!qOpen) { if (panel) panel.remove(); return; }
    if (!panel) { panel = h('div', { id: 'quiverPanel' }); document.getElementById('main').append(panel); }
    panel.replaceChildren(...AREAS.map(([a, label]) => {
      const id = st().quiverLast[a];
      return h('button', { onclick: () => { qOpen = false; if (id) runId(id); UI.quiver(); } }, h('span', { class: 'lbl' }, label), fnLabel(id) || '—');
    }), h('button', { onclick: () => App.undo() }, '↶ ' + _t('실행 취소')), h('button', { onclick: () => App.redo() }, '↷ ' + _t('다시 실행')));
  };

  /* ---------------- top bar ---------------- */
  UI.status = function () {
    const t = document.getElementById('title'); if (!t || !S.info) return;
    const c = App.canvasInfo(), i = S.info.instance;
    const ex = S.explorer ? ` · ⏱ ${S.explorer.world === 'virtual' ? _t('가상') : ''} ${S.explorer.n}/${App.world(S.explorer.world).length}` : '';
    t.replaceChildren(h('b', null, c ? c.name : '—'), ` · ${i.name}${i.id !== i.name ? ' (' + i.id + ')' : ''} · ${App.variant()} · rev ${S.rev}${S.stale ? ' · ' + _t('플립 필요') : ''}${S.vp ? ' · 🔍' : ''}${st().objMode ? ' · 👁' : ''}${ex}`);
    const n = App.dirtyCount(), d = document.getElementById('dirty');
    d.textContent = n; d.classList.toggle('hidden', !n);
  };
  UI.bind = function () {
    const flip = document.getElementById('bFlip');
    let lp = null, long = false;
    flip.addEventListener('pointerdown', () => { long = false; lp = setTimeout(() => { long = true; flip.classList.add('on'); App.commitAndExit(); }, 700); });
    const end = () => { clearTimeout(lp); flip.classList.remove('on'); };
    flip.addEventListener('pointerup', () => { end(); if (!long) App.flip(); });
    flip.addEventListener('pointerleave', end);
    document.getElementById('bCommit').addEventListener('click', () => App.commit());
    document.getElementById('bClear').addEventListener('click', () => App.clear());
    document.getElementById('bMenu').addEventListener('click', () => UI.toggleMenu());
    root.addEventListener('keydown', e => {
      if (e.target.closest && e.target.closest('input,textarea,#witmed')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? App.redo() : App.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); App.commit(); }
      else if (e.key === 'Escape') { S.pick = null; UI.toggleMenu(false); App.render(); }
    });
  };
})(typeof self !== 'undefined' ? self : this);
