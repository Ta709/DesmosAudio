(function initDesmosV14StudioMaster() {
  const existing = document.getElementById('desmos-studio-bar');
  if (existing) existing.remove();

  const bar = document.createElement('div');
  bar.id = 'desmos-studio-bar';
  Object.assign(bar.style, {
    position: 'fixed', top: '10px', left: '50%', transform: 'translateX(-50%)',
    zIndex: '99999', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center',
    background: 'linear-gradient(135deg, #090b10 0%, #151b2b 100%)', color: '#fff',
    padding: '10px 18px', borderRadius: '12px',
    boxShadow: '0 8px 32px rgba(0,0,0,0.75), 0 0 18px rgba(57, 197, 187, 0.4)',
    fontFamily: 'system-ui, sans-serif', fontSize: '13px',
    border: '1px solid #39c5bb'
  });
  bar.innerHTML = `
    <span style="font-weight:900;color:#39c5bb;letter-spacing:0.5px;">🎛️ v14 STUDIO MASTER</span>
    <label>Start(s): <input id="ds-start" type="number" value="0" min="0" style="width:46px;padding:3px 5px;border-radius:4px;border:none;background:#222738;color:#fff;"></label>
    <label>Len(s): <input id="ds-dur" type="number" value="40" min="5" max="45" style="width:46px;padding:3px 5px;border-radius:4px;border:none;background:#222738;color:#fff;"></label>
    <label title="Lower = catches softer singing & whispers">Voice Gate: <input id="ds-gate" type="range" min="0.01" max="0.20" step="0.01" value="0.04" style="width:55px;vertical-align:middle;"></label>
    <label style="cursor:pointer;"><input id="ds-snap" type="checkbox" checked> Pitch Stabilizer</label>
    <button id="ds-pick" style="padding:6px 14px;background:linear-gradient(90deg, #39c5bb, #2f72dc);color:#fff;border:none;border-radius:6px;font-weight:bold;cursor:pointer;box-shadow:0 2px 10px rgba(57,197,187,0.45);">Load MP3 (v14 De-Bled Vocals + FX)</button>
    <span id="ds-status" style="color:#8ab4f8;font-weight:500;">Ready</span>
  `;
  document.body.appendChild(bar);

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'audio/*';
  document.getElementById('ds-pick').onclick = () => input.click();

  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const START_SEC = Math.max(0, parseFloat(document.getElementById('ds-start').value) || 0);
    const DURATION_SEC = Math.min(45, Math.max(5, parseFloat(document.getElementById('ds-dur').value) || 40));
    const VOICE_GATE = parseFloat(document.getElementById('ds-gate').value) || 0.04;
    const PITCH_STAB = document.getElementById('ds-snap').checked;
    const SLICE_MS = 25; // Fast 40 FPS real-time syllable clock
    const NUM_HARM = 20;
    const status = document.getElementById('ds-status');
    status.textContent = '1/3 Decoding & 40-FPS Syllable Scan...';

    try {
      const arrayBuf = await file.arrayBuffer();
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const audioBuf = await audioCtx.decodeAudioData(arrayBuf);

      const sampleRate = audioBuf.sampleRate;
      const ch0 = audioBuf.getChannelData(0);
      const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : ch0;
      const startSample = Math.floor(START_SEC * sampleRate);
      const endSample = Math.min(ch0.length, Math.floor((START_SEC + DURATION_SEC) * sampleRate));
      const stepSamples = Math.floor((SLICE_MS / 1000) * sampleRate);

      const fftSize = 4096;
      const hann = new Float32Array(fftSize);
      for (let i = 0; i < fftSize; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));

      function computeFFT(signalFn) {
        const re = new Float32Array(fftSize);
        const im = new Float32Array(fftSize);
        for (let i = 0; i < fftSize; i++) re[i] = signalFn(i) * hann[i];

        for (let i = 1, j = 0; i < fftSize; i++) {
          let bit = fftSize >> 1;
          for (; j & bit; bit >>= 1) j ^= bit;
          j ^= bit;
          if (i < j) { [re[i], re[j]] = [re[j], re[i]]; }
        }
        for (let len = 2; len <= fftSize; len <<= 1) {
          const half = len >> 1;
          const ang = (-2 * Math.PI) / len;
          const wRe = Math.cos(ang), wIm = Math.sin(ang);
          for (let i = 0; i < fftSize; i += len) {
            let uRe = 1, uIm = 0;
            for (let j = 0; j < half; j++) {
              const vRe = re[i + j + half] * uRe - im[i + j + half] * uIm;
              const vIm = re[i + j + half] * uIm + im[i + j + half] * uRe;
              re[i + j + half] = re[i + j] - vRe;
              im[i + j + half] = im[i + j] - vIm;
              re[i + j] += vRe;
              im[i + j] += vIm;
              [uRe, uIm] = [uRe * wRe - uIm * wIm, uRe * wIm + uIm * wRe];
            }
          }
        }
        const mags = new Float32Array(fftSize / 2);
        for (let i = 0; i < mags.length; i++) mags[i] = Math.hypot(re[i], im[i]) / fftSize;
        return mags;
      }

      function trackVocalF0(centerMags, prevF0) {
        const minB = Math.floor((125 * fftSize) / sampleRate);
        const maxB = Math.floor((620 * fftSize) / sampleRate);
        let bestB = 0, bestScore = 0;

        for (let b = minB; b <= maxB; b++) {
          let sum = 0;
          for (let h = 1; h <= 7; h++) {
            const hb = b * h;
            if (hb < centerMags.length - 1) {
              const pk = Math.max(centerMags[hb - 1], centerMags[hb], centerMags[hb + 1]);
              sum += pk * Math.pow(0.86, h - 1);
            }
          }
          const halfB = Math.round(b / 2);
          if (halfB >= minB && centerMags[halfB] > centerMags[b] * 0.68) {
            sum *= 0.52;
          }
          const hz = (b * sampleRate) / fftSize;
          if (prevF0 > 0) {
            const cents = Math.abs(1200 * Math.log2(hz / prevF0));
            if (cents < 90) sum *= 1.35;
          }
          if (sum > bestScore) { bestScore = sum; bestB = b; }
        }

        if (bestB <= 1) return { f0: 0, strength: 0 };
        const y0 = centerMags[bestB - 1], y1 = centerMags[bestB], y2 = centerMags[bestB + 1];
        const denom = y0 - 2 * y1 + y2;
        const delta = denom !== 0 ? 0.5 * (y0 - y2) / denom : 0;
        let f0 = ((bestB + delta) * sampleRate) / fftSize;

        if (PITCH_STAB && f0 > 0) {
          const midi = 69 + 12 * Math.log2(f0 / 440);
          const nearest = Math.round(midi);
          const diff = midi - nearest;
          const tuned = Math.abs(diff) < 0.35 ? nearest + diff * 0.65 : midi;
          f0 = 440 * Math.pow(2, (tuned - 69) / 12);
        }
        return { f0, strength: bestScore };
      }

      // Spectral-Floor De-Bled Formant Sampler:
      // Subtracts local broadband guitar/reverb wash so ONLY sharp vocal formants shape the words!
      function sampleCleanVowelFormant(centerMags, freqHz) {
        if (freqHz <= 0 || freqHz >= sampleRate / 2) return 0;
        const bCenter = Math.round((freqHz * fftSize) / sampleRate);
        const peakRad = Math.max(1, Math.round((26 * fftSize) / sampleRate));
        const bgRad = Math.max(5, Math.round((140 * fftSize) / sampleRate));

        let peak = 0;
        for (let b = Math.max(1, bCenter - peakRad); b <= Math.min(centerMags.length - 1, bCenter + peakRad); b++) {
          if (centerMags[b] > peak) peak = centerMags[b];
        }
        let bgSum = 0, bgCnt = 0;
        for (let b = Math.max(1, bCenter - bgRad); b <= Math.min(centerMags.length - 1, bCenter + bgRad); b++) {
          if (Math.abs(b - bCenter) > peakRad) {
            bgSum += centerMags[b];
            bgCnt++;
          }
        }
        const localFloor = bgCnt > 0 ? (bgSum / bgCnt) : 0;
        return Math.max(0, peak - localFloor * 0.85);
      }

      function extractCleanBg(mags, minHz, maxHz, count, sepCents, blockedF0) {
        const minB = Math.max(2, Math.floor((minHz * fftSize) / sampleRate));
        const maxB = Math.min(mags.length - 3, Math.floor((maxHz * fftSize) / sampleRate));
        let sum = 0;
        for (let b = minB; b <= maxB; b++) sum += mags[b];
        const floor = (sum / Math.max(1, maxB - minB)) * 1.65;
        const raw = [];

        for (let b = minB; b <= maxB; b++) {
          if (mags[b] > floor && mags[b] > mags[b - 1] && mags[b] > mags[b + 1]) {
            const denom = mags[b - 1] - 2 * mags[b] + mags[b + 1];
            const delta = denom !== 0 ? 0.5 * (mags[b - 1] - mags[b + 1]) / denom : 0;
            const freq = ((b + delta) * sampleRate) / fftSize;

            if (blockedF0 > 0) {
              const ratio = freq / blockedF0;
              const nh = Math.round(ratio);
              if (nh >= 1 && nh <= 12 && Math.abs(ratio - nh) < 0.05) continue;
            }
            raw.push({ freq, mag: mags[b] });
          }
        }
        raw.sort((a, b) => b.mag - a.mag);
        const out = [];
        for (const p of raw) {
          if (out.every(c => Math.abs(1200 * Math.log2(p.freq / c.freq)) >= sepCents)) {
            out.push(p);
            if (out.length === count) break;
          }
        }
        return out;
      }

      const frames = [];
      let globalVocRef = 0.001;
      let globalBgRef = 0.0005;
      let globalConsRef = 0.0002;
      let prevF0 = 0;

      for (let pos = startSample; pos + fftSize < endSample; pos += stepSamples) {
        if (frames.length % 120 === 0) {
          status.textContent = `1/3 Scanning 25ms syllable frames (${frames.length})...`;
          await new Promise(r => setTimeout(r, 0));
        }
        const mixMags = computeFFT(i => 0.5 * (ch0[pos + i] + ch1[pos + i]));
        let sideMags = mixMags;
        const centerMags = new Float32Array(mixMags.length);

        if (audioBuf.numberOfChannels > 1) {
          sideMags = computeFFT(i => 0.5 * (ch0[pos + i] - ch1[pos + i]));
          for (let b = 0; b < mixMags.length; b++) {
            // Stronger 0.72 side subtraction strips stereo guitar chords from the vocal center!
            centerMags[b] = Math.max(0, mixMags[b] - 0.72 * sideMags[b]);
          }
        } else {
          centerMags.set(mixMags);
        }

        const pitch = trackVocalF0(centerMags, prevF0);
        if (pitch.f0 > 0) prevF0 = pitch.f0;
        if (pitch.strength > globalVocRef) globalVocRef = 0.88 * globalVocRef + 0.12 * pitch.strength;

        let bPk = 0;
        for (let b = 6; b < 140; b++) if (mixMags[b] > bPk) bPk = mixMags[b];
        if (bPk > globalBgRef) globalBgRef = 0.88 * globalBgRef + 0.12 * bPk;

        const bC1 = Math.floor((3400 * fftSize) / sampleRate);
        const bC2 = Math.min(centerMags.length - 1, Math.floor((8500 * fftSize) / sampleRate));
        let consE = 0;
        for (let b = bC1; b <= bC2; b++) consE += centerMags[b];
        consE /= Math.max(1, bC2 - bC1);
        if (consE > globalConsRef) globalConsRef = 0.88 * globalConsRef + 0.12 * consE;

        frames.push({ mixMags, sideMags, centerMags, pitch, consE });
      }

      status.textContent = '2/3 De-Bleeding Words & Building Delayed Vibrato Envelopes...';
      await new Promise(r => setTimeout(r, 0));

      const numFrames = frames.length;
      const V_F0 = new Float32Array(numFrames);
      const H_ARRAYS = Array.from({ length: NUM_HARM }, () => new Float32Array(numFrames));
      const CONS_G = new Float32Array(numFrames);
      const DUCK_G = new Float32Array(numFrames);
      const VIB_G = new Float32Array(numFrames);

      const B_F1 = new Float32Array(numFrames), B_G1 = new Float32Array(numFrames);
      const G_F = Array.from({ length: 4 }, () => new Float32Array(numFrames));
      const G_G = Array.from({ length: 4 }, () => new Float32Array(numFrames));

      let heldF0 = 220, vocEnv = 0, smoothDuck = 0, steadyFrames = 0;
      let prevBF = 98, prevBG = 0;
      let prevGF = [220, 330, 440, 550], prevGG = [0, 0, 0, 0];

      for (let i = 0; i < numFrames; i++) {
        const { mixMags, sideMags, centerMags, pitch, consE } = frames[i];
        const relVoc = pitch.strength / Math.max(1e-5, globalVocRef);
        const isVoiced = pitch.f0 > 0 && relVoc > VOICE_GATE;

        if (isVoiced) {
          const centsMove = Math.abs(1200 * Math.log2(pitch.f0 / heldF0));
          if (centsMove < 55) steadyFrames++;
          else steadyFrames = 0;

          if (centsMove < 140) {
            heldF0 = 0.84 * pitch.f0 + 0.16 * heldF0;
          } else {
            heldF0 = pitch.f0;
          }
          const tgt = Math.min(1, Math.pow(relVoc, 0.45));
          vocEnv = 0.88 * tgt + 0.12 * vocEnv;
        } else {
          steadyFrames = 0;
          heldF0 *= 0.997;
          vocEnv *= 0.50;
          if (vocEnv < 0.01) vocEnv = 0;
        }

        V_F0[i] = heldF0;
        // Delayed VOCALOID vibrato: blooms after ~150ms (6 frames at 25ms) of held notes
        const vibLvl = steadyFrames >= 6 ? Math.min(1, (steadyFrames - 5) / 8) : 0;
        VIB_G[i] = vibLvl;

        const rawH = new Float32Array(NUM_HARM);
        let maxH = 1e-6;
        for (let h = 1; h <= NUM_HARM; h++) {
          const hHz = heldF0 * h;
          const cleanEnvAmp = sampleCleanVowelFormant(centerMags, hHz);
          const clarityBoost = hHz >= 750 && hHz <= 3500 ? 1.75 : 1.0;
          const shaped = Math.pow(cleanEnvAmp, 1.38) * Math.pow(1 / h, 0.22) * clarityBoost;
          rawH[h - 1] = shaped;
          if (shaped > maxH) maxH = shaped;
        }

        for (let h = 0; h < NUM_HARM; h++) {
          const g = vocEnv > 0 ? Math.pow(rawH[h] / maxH, 0.65) * vocEnv : 0;
          H_ARRAYS[h][i] = g < 0.008 ? 0 : g;
        }

        const relCons = consE / Math.max(1e-6, globalConsRef);
        const cBurst = relCons > 0.22 ? Math.min(1, Math.pow(relCons, 0.75) * 0.95) : 0;
        CONS_G[i] = cBurst < 0.02 ? 0 : cBurst;

        const activeSpeech = Math.max(vocEnv, cBurst * 0.7);
        smoothDuck = activeSpeech > smoothDuck ? 0.82 * activeSpeech + 0.18 * smoothDuck : 0.45 * activeSpeech + 0.55 * smoothDuck;
        DUCK_G[i] = smoothDuck < 0.01 ? 0 : smoothDuck;

        const activeF0 = vocEnv > 0.08 ? heldF0 : 0;
        const bPk = extractCleanBg(mixMags, 55, 165, 1, 200, activeF0);
        if (bPk.length > 0) {
          const midi = Math.round(69 + 12 * Math.log2(bPk[0].freq / 440));
          prevBF = 440 * Math.pow(2, (midi - 69) / 12);
          const tg = Math.min(1, Math.pow(bPk[0].mag / globalBgRef, 0.72) * 0.82);
          prevBG = 0.80 * tg + 0.20 * prevBG;
        } else {
          prevBG *= 0.65;
          if (prevBG < 0.008) prevBG = 0;
        }
        B_F1[i] = prevBF;
        B_G1[i] = prevBG;

        const gPks = extractCleanBg(sideMags, 165, 1100, 4, 140, activeF0);
        const usedG = new Array(gPks.length).fill(false);
        for (let s = 0; s < 4; s++) {
          let best = -1, bestC = 55;
          for (let p = 0; p < gPks.length; p++) {
            if (usedG[p]) continue;
            const c = Math.abs(1200 * Math.log2(gPks[p].freq / prevGF[s]));
            if (c < bestC) { bestC = c; best = p; }
          }
          if (best !== -1) {
            usedG[best] = true;
            prevGF[s] = 0.75 * gPks[best].freq + 0.25 * prevGF[s];
            const tg = Math.min(1, Math.pow(gPks[best].mag / globalBgRef, 0.72) * 0.74);
            prevGG[s] = 0.80 * tg + 0.20 * prevGG[s];
          } else {
            prevGF[s] *= 0.997;
            prevGG[s] *= 0.64;
            if (prevGG[s] < 0.008) prevGG[s] = 0;
          }
        }
        for (let p = 0; p < gPks.length; p++) {
          if (usedG[p]) continue;
          const slot = prevGG.findIndex(g => g === 0);
          if (slot === -1) break;
          prevGF[slot] = gPks[p].freq;
          prevGG[slot] = Math.min(1, Math.pow(gPks[p].mag / globalBgRef, 0.72) * 0.74) * 0.65;
        }
        for (let s = 0; s < 4; s++) {
          G_F[s][i] = prevGF[s];
          G_G[s][i] = prevGG[s];
        }
      }

      status.textContent = '3/3 Building v14 Studio Master Graph...';
      await new Promise(r => setTimeout(r, 0));

      const fmt = (arr, dec) => `[${Array.from(arr, v => (dec === 3 && v < 0.006 ? '0' : v.toFixed(dec))).join(',')}]`;

      const dataExprs = [
        { type: 'expression', id: 'dvf', folderId: 'f_data', latex: `F_{v} = ${fmt(V_F0, 2)}` },
        ...H_ARRAYS.map((arr, idx) => ({
          type: 'expression', id: `dh${idx + 1}`, folderId: 'f_data', latex: `H_{${idx + 1}} = ${fmt(arr, 3)}`
        })),
        { type: 'expression', id: 'dcn', folderId: 'f_data', latex: `C_{s} = ${fmt(CONS_G, 3)}` },
        { type: 'expression', id: 'ddk', folderId: 'f_data', latex: `D_{v} = ${fmt(DUCK_G, 3)}` },
        { type: 'expression', id: 'dvb', folderId: 'f_data', latex: `B_{v} = ${fmt(VIB_G, 3)}` },
        { type: 'expression', id: 'dbf', folderId: 'f_data', latex: `F_{b} = ${fmt(B_F1, 1)}` },
        { type: 'expression', id: 'dbg', folderId: 'f_data', latex: `G_{b} = ${fmt(B_G1, 3)}` },
        ...G_F.map((arr, idx) => ({
          type: 'expression', id: `dgf${idx + 1}`, folderId: 'f_data', latex: `F_{g${idx + 1}} = ${fmt(arr, 1)}`
        })),
        ...G_G.map((arr, idx) => ({
          type: 'expression', id: `dgg${idx + 1}`, folderId: 'f_data', latex: `G_{g${idx + 1}} = ${fmt(arr, 3)}`
        }))
      ];

      const state = Calc.getState();
      state.expressions.list = [
        { type: 'expression', id: 'time', latex: 't = 1', sliderBounds: { min: '1', max: `${numFrames}`, step: '1' } },
        { type: 'expression', id: 'idx',  latex: 'i = \\operatorname{floor}(t)' },
        { type: 'expression', id: 'tot',  latex: `N = ${numFrames}` },
        { type: 'expression', id: 'spd',  latex: 'S_{sp} = 1.0', sliderBounds: { min: '0.5', max: '1.5', step: '0.05' } },
        { type: 'expression', id: 'key',  latex: 'K_{sh} = 0',   sliderBounds: { min: '-12', max: '12', step: '1' } },
        // Instant Studio Mode Switcher: 0 = Full Mix | 1 = Acapella Words Only | 2 = Karaoke Instrumental
        { type: 'expression', id: 'mode', latex: 'M_{solo} = 0', sliderBounds: { min: '0', max: '2', step: '1' } },
        { type: 'expression', id: 'pmul', latex: 'P = 2^{K_{sh}/12}' },

        { type: 'folder', id: 'f_voc',  title: '🗣️ De-Bled Lyric Vocoder + Chorus Double & Vibrato', collapsed: false },
        { type: 'folder', id: 'f_bg',   title: '🎸 Auto-Ducked Guitar & Bass + Octave Shimmer', collapsed: false },
        { type: 'folder', id: 'f_vis',  title: '🌌 Live Singing Pitch Orb + 20-Harmonic Ribbon', collapsed: false },
        { type: 'folder', id: 'f_data', title: '📦 40-FPS Syllable Data Arrays (Keep Collapsed)', collapsed: true },

        // VOCAL & STUDIO FX CONTROLS
        { type: 'expression', id: 'vv_s', folderId: 'f_voc', latex: 'V_{v} = 1.90', sliderBounds: { min: '0', max: '3.0', step: '0.05' } },
        { type: 'expression', id: 'vc_s', folderId: 'f_voc', latex: 'V_{c} = 0.80', sliderBounds: { min: '0', max: '2.0', step: '0.05' } },
        { type: 'expression', id: 'vd_s', folderId: 'f_voc', latex: 'W_{ch} = 0.35', sliderBounds: { min: '0', max: '1.0', step: '0.05' } },
        { type: 'expression', id: 'vb_d', folderId: 'f_voc', latex: 'W_{vb} = 0.0035', sliderBounds: { min: '0', max: '0.012', step: '0.0005' } },

        { type: 'expression', id: 'mvoc', folderId: 'f_voc', latex: 'M_{v} = \\{M_{solo} = 2: 0, 1\\}' },
        { type: 'expression', id: 'fvoc', folderId: 'f_voc', latex: 'f_{v} = P F_{v}[i] (1 + W_{vb} B_{v}[i] \\sin(0.86 t))' },
        { type: 'expression', id: 'gvoc', folderId: 'f_voc', latex: 'g_{v} = M_{v} V_{v} \\cdot [H_{1}[i], H_{2}[i], H_{3}[i], H_{4}[i], H_{5}[i], H_{6}[i], H_{7}[i], H_{8}[i], H_{9}[i], H_{10}[i], H_{11}[i], H_{12}[i], H_{13}[i], H_{14}[i], H_{15}[i], H_{16}[i], H_{17}[i], H_{18}[i], H_{19}[i], H_{20}[i]]' },
        { type: 'expression', id: 'tvoc', folderId: 'f_voc', latex: '\\operatorname{tone}(f_{v} \\cdot [1...20], g_{v})' },
        // Stereo-Detuned Vocal Chorus Double (adds studio vocal fullness!)
        { type: 'expression', id: 'tdbl', folderId: 'f_voc', latex: '\\operatorname{tone}(1.0038 f_{v} \\cdot [1...10], W_{ch} g_{v}[1...10])' },
        // Unvoiced Consonant Burst
        { type: 'expression', id: 'tcon', folderId: 'f_voc', latex: '\\operatorname{tone}([3450, 4620, 5890, 7150], M_{v} V_{c} C_{s}[i] \\cdot [0.42, 0.36, 0.28, 0.20])' },

        // INSTRUMENTS + SHIMMER
        { type: 'expression', id: 'vb_s', folderId: 'f_bg', latex: 'V_{b} = 0.75', sliderBounds: { min: '0', max: '2.0', step: '0.05' } },
        { type: 'expression', id: 'vg_s', folderId: 'f_bg', latex: 'V_{g} = 0.70', sliderBounds: { min: '0', max: '2.0', step: '0.05' } },
        { type: 'expression', id: 'vs_s', folderId: 'f_bg', latex: 'V_{sh} = 0.25', sliderBounds: { min: '0', max: '1.0', step: '0.05' } },
        { type: 'expression', id: 'dk_s', folderId: 'f_bg', latex: 'D_{a} = 0.50', sliderBounds: { min: '0', max: '0.85', step: '0.05' } },
        { type: 'expression', id: 'dk_m', folderId: 'f_bg', latex: 'M_{b} = \\{M_{solo} = 1: 0, 1 - D_{a} D_{v}[i]\\}' },

        { type: 'expression', id: 'fgtr', folderId: 'f_bg', latex: 'f_{g} = P \\cdot [F_{g1}[i], F_{g2}[i], F_{g3}[i], F_{g4}[i]]' },
        { type: 'expression', id: 'ggtr', folderId: 'f_bg', latex: 'g_{g} = M_{b} V_{g} \\cdot [G_{g1}[i], G_{g2}[i], G_{g3}[i], G_{g4}[i]]' },
        { type: 'expression', id: 'tb',   folderId: 'f_bg', latex: '\\operatorname{tone}(P F_{b}[i] \\cdot [1, 2], M_{b} V_{b} G_{b}[i] \\cdot [1.0, 0.32])' },
        { type: 'expression', id: 'tg',   folderId: 'f_bg', latex: '\\operatorname{tone}(f_{g}, g_{g})' },
        // Acoustic Guitar Octave Shimmer
        { type: 'expression', id: 'tsh',  folderId: 'f_bg', latex: '\\operatorname{tone}(2 f_{g}, V_{sh} g_{g})' },

        // VISUALIZER: Harmonic Wave Ribbon + Singing Pitch Orb + 25-Bar Spectrum
        { type: 'expression', id: 'w1', folderId: 'f_vis', latex: 'y = 7.6 + 1.3 g_{v}[1]\\sin(0.45 x + 0.5 t) + 0.9 g_{v}[3]\\sin(0.95 x - 0.8 t) + 1.0 M_{b} V_{b} G_{b}[i]\\sin(0.25 x + 0.3 t) \\{0 \\le x \\le 26\\}', color: '#39c5bb', lineWidth: '2.5' },
        { type: 'expression', id: 'vp', folderId: 'f_vis', latex: '(0.3, \\{g_{v}[1] > 0.03: 1 + (F_{v}[i] - 120)/65, 0\\})', color: '#c74440', pointSize: '13' },
        { type: 'expression', id: 'vv', folderId: 'f_vis', latex: '([1...20], 4.2 g_{v})', color: '#39c5bb', points: true, lines: true, lineWidth: '2.5' },
        { type: 'expression', id: 'vb', folderId: 'f_vis', latex: '([21], 6.5 M_{b} V_{b} G_{b}[i])', color: '#388c46', pointSize: '12' },
        { type: 'expression', id: 'vg', folderId: 'f_vis', latex: '([22...25], 6.5 g_{g})', color: '#fa7e19', points: true, lines: true, lineWidth: '2' },

        ...dataExprs
      ];

      state.expressions.ticker = {
        handlerLatex: `t \\to \\operatorname{mod}(t - 1 + S_{sp} \\frac{\\operatorname{dt}}{${SLICE_MS}}, N) + 1`,
        minStepLatex: `${SLICE_MS}`,
        open: true,
        playing: false
      };
      Calc.setState(state);
      Calc.setMathBounds({ left: -0.5, right: 26.5, bottom: -0.5, top: 9.8 });

      setTimeout(() => {
        const analysis = Calc.expressionAnalysis || {};
        const errors = Object.entries(analysis).filter(([, v]) => v && v.error);
        if (errors.length === 0) {
          status.textContent = `🎛️ v14 STUDIO MASTER Ready (0 Errors, De-Bled Words + Acapella Switch)! Unmute + Play ▶`;
          status.style.color = '#39c5bb';
        } else {
          status.textContent = `⚠️ Expr ${errors[0][0]}: ${errors[0][1].error}`;
          status.style.color = '#f28b82';
        }
      }, 250);
    } catch (err) {
      status.textContent = 'Error: ' + err.message;
      status.style.color = '#f28b82';
      console.error(err);
    }
  };
})();
