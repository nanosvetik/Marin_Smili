import { SimliClient } from 'https://esm.sh/simli-client@latest';

const videoEl = document.getElementById('simli-video');
const simliAudioEl = document.getElementById('simli-audio');
const statusEl = document.getElementById('status');
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');

let simli = new SimliClient();
let pc = null;
let audioCtx = null;
let audioWorkletNode = null;

function initSimliEvents() {
    simli.on('connected', () => {
        console.log('Simli Connected');
    });
    simli.on('failed', (e) => {
        console.error('Simli Failed:', e);
        statusEl.innerText = 'Error: ' + JSON.stringify(e);
    });
}

async function startOpenAI() {
    statusEl.innerText = 'Connecting to OpenAI...';

    // 1. Get Token
    const tokenResp = await fetch('/openai-ephemeral-token', { method: 'POST' });
    if (!tokenResp.ok) throw new Error('Failed to get OpenAI token');
    const tokenData = await tokenResp.json();
    const EPHEMERAL_KEY = tokenData.client_secret.value;

    pc = new RTCPeerConnection();

    pc.ontrack = async (e) => {
        console.log('Received OpenAI Audio Track');

        if (simli && audioCtx) {
            console.log("Setting up AudioWorklet for Simli Transmission...");

            // Resume context if needed
            if (audioCtx.state === 'suspended') {
                await audioCtx.resume();
            }

            const source = audioCtx.createMediaStreamSource(e.streams[0]);

            // Create Worklet Node
            audioWorkletNode = new AudioWorkletNode(audioCtx, 'pcm-processor');

            // Worklet -> Simli (Data Only)
            audioWorkletNode.port.onmessage = (event) => {
                const int16Chunk = event.data;
                const byteBuffer = new Uint8Array(int16Chunk.buffer);
                simli.sendAudioData(byteBuffer);
            };

            source.connect(audioWorkletNode);
            // DO NOT connect to destination. We don't want to hear this path locally.
            // Simli will send the audio back via 'syncAudio: True'
        }
    };

    const ms = await navigator.mediaDevices.getUserMedia({ audio: true });
    pc.addTrack(ms.getTracks()[0]);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    const baseUrl = "https://api.openai.com/v1/realtime";
    const model = "gpt-4o-realtime-preview-2024-12-17";

    const sdpResponse = await fetch(`${baseUrl}?model=${model}`, {
        method: "POST",
        body: offer.sdp,
        headers: {
            Authorization: `Bearer ${EPHEMERAL_KEY}`,
            "Content-Type": "application/sdp",
        },
    });

    const answerSdp = await sdpResponse.text();
    await pc.setRemoteDescription({
        type: "answer",
        sdp: answerSdp,
    });

    console.log('OpenAI Connected');
}

async function startSimli() {
    statusEl.innerText = 'Connecting to Simli...';

    const resp = await fetch('/token', { method: 'POST' });
    if (!resp.ok) throw new Error('Failed to get Simli token');
    const data = await resp.json();

    initSimliEvents();

    simli.Initialize({
        session_token: data.session_token,
        videoRef: videoEl,
        audioRef: simliAudioEl,
    });

    await simli.start();
}

async function startSession() {
    btnStart.disabled = true;
    try {
        // Initialize AudioContext
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
        }

        // Define Worklet Blob
        const workletCode = `
          class PCMProcessor extends AudioWorkletProcessor {
            constructor() {
              super();
              this.buffer = new Int16Array(0);
              // 6000 bytes = 3000 samples = 187.5ms at 16k
              // This chunk size is what Simli RECOMMENDS for stability.
              this.CHUNK_SIZE_SAMPLES = 3000; 
            }
            process(inputs, outputs, parameters) {
              const input = inputs[0];
              if (!input || input.length === 0) return true;
              const inputChannel = input[0];

              // Downsample/Convert Float32 -> Int16
              const samples = new Int16Array(inputChannel.length);
              for (let i = 0; i < inputChannel.length; i++) {
                let s = Math.max(-1, Math.min(1, inputChannel[i]));
                s = s < 0 ? s * 0x8000 : s * 0x7FFF;
                samples[i] = s;
              }

              // Accumulate
              const newBuffer = new Int16Array(this.buffer.length + samples.length);
              newBuffer.set(this.buffer);
              newBuffer.set(samples, this.buffer.length);
              this.buffer = newBuffer;

              // Flush Chunks
              while (this.buffer.length >= this.CHUNK_SIZE_SAMPLES) {
                const chunk = this.buffer.slice(0, this.CHUNK_SIZE_SAMPLES);
                this.buffer = this.buffer.slice(this.CHUNK_SIZE_SAMPLES);
                this.port.postMessage(chunk);
              }
              return true;
            }
          }
          registerProcessor('pcm-processor', PCMProcessor);
        `;

        const blob = new Blob([workletCode], { type: 'application/javascript' });
        const workletUrl = URL.createObjectURL(blob);

        // Load Worklet
        try {
            await audioCtx.audioWorklet.addModule(workletUrl);
            console.log("AudioWorklet loaded successfully");
        } catch (err) {
            console.error("AudioWorklet failed:", err);
            throw err;
        }

        await startSimli();
        await startOpenAI();
        statusEl.innerText = 'Session Active (Worklet Sender + Sync Playback)';
        btnStop.disabled = false;
    } catch (e) {
        console.error(e);
        statusEl.innerText = 'Error: ' + e.message;
        btnStart.disabled = false;
    }
}

async function stopSession() {
    if (simli) simli.close();
    if (pc) pc.close();
    if (audioCtx) audioCtx.close();
    window.location.reload();
}

btnStart.onclick = startSession;
btnStop.onclick = stopSession;
