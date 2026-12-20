import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import { VoiceAudioEngine } from './audioEngine';
import {
  detectLanguageFromText,
  detectRequestedLanguageCommand,
  getVoiceLanguageDirective,
  saveVoiceLanguage,
} from './languages';
import type { MediaVerificationResponse } from '../uploadVerifier';
import { getActiveVoiceInvestigationContext } from '../liveInvestigation';

export type VoiceAssistantState =
  | 'IDLE'
  | 'CONNECTING'
  | 'LISTENING'
  | 'PROCESSING_REQUEST'
  | 'FETCHING_ANALYTICS'
  | 'INVESTIGATING'
  | 'GENERATING_CONCLUSION'
  | 'SPEAKING'
  | 'WAITING_FOR_FOLLOWUP'
  | 'ERROR'
  | 'DISCONNECTED';

export interface VoiceTranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  finalized: boolean;
}

export interface VoiceAnalyticsEvidence {
  id: string;
  toolName: string;
  arguments: Record<string, unknown>;
  result: Record<string, any>;
  receivedAt: string;
}

export interface VoiceSessionSnapshot {
  state: VoiceAssistantState;
  connected: boolean;
  muted: boolean;
  paused: boolean;
  language: string;
  detectedLanguage: string | null;
  model: string;
  inputLevel: number;
  outputLevel: number;
  transcript: VoiceTranscriptEntry[];
  latestEvidence: VoiceAnalyticsEvidence | null;
  evidenceHistory: VoiceAnalyticsEvidence[];
  activeToolName: string | null;
  errorMessage: string | null;
  detailedModeRequested: boolean;
}

interface TokenResponse {
  token: string;
  model: string;
  apiVersion: string;
  sessionId: string;
  expiresAt: string;
  systemInstruction: string;
  tools: any[];
  thinkingConfig?: Record<string, any>;
  realtimeInputConfig?: Record<string, any>;
}

export class VoiceSessionManager {
  private session: Session | null = null;
  private audio = new VoiceAudioEngine();
  private sessionId = '';
  private tokenData: TokenResponse | null = null;
  private resumptionHandle: string | undefined;
  private intentionalClose = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 3;
  private cancelledToolIds = new Set<string>();
  private speakingTurnOpen = false;
  private hasMicCapture = false;

  private snapshot: VoiceSessionSnapshot = {
    state: 'IDLE',
    connected: false,
    muted: false,
    paused: false,
    language: 'en',
    detectedLanguage: null,
    model: '',
    inputLevel: 0,
    outputLevel: 0,
    transcript: [],
    latestEvidence: null,
    evidenceHistory: [],
    activeToolName: null,
    errorMessage: null,
    detailedModeRequested: false,
  };

  private listeners = new Set<(snap: VoiceSessionSnapshot) => void>();

  public subscribe(listener: (snap: VoiceSessionSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): VoiceSessionSnapshot {
    return this.snapshot;
  }

  private emit(patch: Partial<VoiceSessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      fn(this.snapshot);
    }
  }

  private appendOrUpdateTranscript(role: 'user' | 'assistant' | 'system', text: string, finalized = false): void {
    const clean = text;
    if (!clean.trim()) return;

    const list = [...this.snapshot.transcript];
    const last = list[list.length - 1];
    if (last && last.role === role && !last.finalized && role !== 'system') {
      list[list.length - 1] = {
        ...last,
        text: role === 'assistant' ? `${last.text}${clean}` : `${last.text}${clean}`,
        finalized,
      };
    } else {
      list.push({
        id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role,
        text: clean.trimStart(),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        finalized,
      });
    }
    this.emit({ transcript: list.slice(-40) });
  }

  private finalizeRole(role: 'user' | 'assistant'): void {
    const list = this.snapshot.transcript.map((item, idx) =>
      idx === this.snapshot.transcript.length - 1 && item.role === role
        ? { ...item, finalized: true }
        : item,
    );
    this.emit({ transcript: list });
  }

  public async start(language = 'en'): Promise<void> {
    if (this.snapshot.state === 'CONNECTING' || this.snapshot.connected) return;
    this.intentionalClose = false;
    this.reconnectAttempts = 0;
    this.resumptionHandle = undefined;
    this.emit({
      state: 'CONNECTING',
      language,
      errorMessage: null,
      muted: false,
      paused: false,
      detailedModeRequested: false,
    });

    try {
      const activeContext = getActiveVoiceInvestigationContext();
      const resp = await fetch('/api/voice/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, activeContext }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok || !body?.token) {
        throw new Error(body?.error || `Voice session initialization failed (${resp.status})`);
      }

      this.tokenData = body as TokenResponse;
      this.sessionId = this.tokenData.sessionId;
      this.emit({ model: this.tokenData.model });

      await this.connectLiveSocket();

      if (!this.hasMicCapture) {
        try {
          await this.audio.startCapture({
            onPcmChunk: (base64Pcm, level) => {
              if (level >= 0) {
                const patch: Partial<VoiceSessionSnapshot> = { inputLevel: level };
                // Immediately signal capture state when user starts speaking a follow-up
                if (this.snapshot.state === 'WAITING_FOR_FOLLOWUP' && level >= 0.035 && !this.snapshot.muted && !this.snapshot.paused) {
                  patch.state = 'LISTENING';
                }
                this.emit(patch);
              }
              if (this.session && this.snapshot.connected && !this.snapshot.muted && !this.snapshot.paused) {
                try {
                  this.session.sendRealtimeInput({
                    audio: {
                      data: base64Pcm,
                      mimeType: 'audio/pcm;rate=16000',
                    },
                  });
                } catch {
                  // socket might be closing/reconnecting
                }
              }
            },
            onOutputLevel: (level) => {
              if (level !== this.snapshot.outputLevel) {
                this.emit({ outputLevel: level });
              }
            },
            onSpeakingEnded: () => {
              if (!this.speakingTurnOpen && this.snapshot.state === 'SPEAKING') {
                this.emit({ state: 'WAITING_FOR_FOLLOWUP', outputLevel: 0 });
              }
            },
          });
          this.hasMicCapture = true;
        } catch (micErr: any) {
          // Keep the session usable in text fallback mode even if microphone permission is denied!
          const msg = micErr?.name === 'NotAllowedError'
            ? 'Microphone permission denied. You can still type questions below.'
            : `Microphone unavailable (${micErr?.message || 'unknown error'}). Text input remains active.`;
          this.appendOrUpdateTranscript('system', msg, true);
        }
      }
    } catch (err: any) {
      this.emit({
        state: 'ERROR',
        connected: false,
        errorMessage: err?.message || 'Failed to connect to Gemini Live.',
      });
    }
  }

  private async connectLiveSocket(resumeHandle?: string): Promise<void> {
    if (!this.tokenData) throw new Error('Missing ephemeral session token');
    const ai = new GoogleGenAI({
      apiKey: this.tokenData.token,
      httpOptions: { apiVersion: (this.tokenData.apiVersion as any) || 'v1alpha' },
    });

    const liveConfig: Record<string, any> = {
      responseModalities: [Modality.AUDIO],
      systemInstruction: this.tokenData.systemInstruction,
      tools: [{ functionDeclarations: this.tokenData.tools }],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
    };
    if (this.tokenData.thinkingConfig) {
      liveConfig.thinkingConfig = this.tokenData.thinkingConfig;
    }
    if (this.tokenData.realtimeInputConfig) {
      liveConfig.realtimeInputConfig = this.tokenData.realtimeInputConfig;
    }

    this.session = await ai.live.connect({
      model: this.tokenData.model,
      config: liveConfig,
      callbacks: {
        onopen: () => {
          this.reconnectAttempts = 0;
          this.emit({ connected: true, errorMessage: null });
        },
        onmessage: (msg) => {
          this.handleServerMessage(msg);
        },
        onerror: (err) => {
          console.warn('Gemini Live socket error:', err);
          if (!this.intentionalClose) {
            this.emit({
              errorMessage: err?.message || 'Voice connection interrupted.',
            });
          }
        },
        onclose: (evt) => {
          this.session = null;
          this.emit({ connected: false, inputLevel: 0, outputLevel: 0 });
          if (this.intentionalClose) {
            this.emit({ state: 'DISCONNECTED' });
            return;
          }
          // Try transparent session resumption if we have a handle or quota allows
          if (this.reconnectAttempts < this.maxReconnectAttempts && evt?.code !== 1008) {
            this.attemptReconnect();
          } else {
            this.emit({
              state: 'ERROR',
              errorMessage: evt?.reason || 'Voice connection closed unexpectedly. Tap Reconnect to continue.',
            });
          }
        },
      },
    });
  }

  private attemptReconnect(): void {
    this.reconnectAttempts += 1;
    const delayMs = 700 * Math.pow(2, this.reconnectAttempts - 1);
    this.emit({
      state: 'CONNECTING',
      errorMessage: `Reconnecting voice session (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})…`,
    });
    setTimeout(async () => {
      if (this.intentionalClose) return;
      try {
        // Refresh token if resumption handle unavailable or token might be exhausted
        if (!this.resumptionHandle) {
          const resp = await fetch('/api/voice/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ language: this.snapshot.language }),
          });
          if (resp.ok) {
            this.tokenData = await resp.json();
            this.sessionId = this.tokenData!.sessionId;
          }
        }
        await this.connectLiveSocket(this.resumptionHandle);
      } catch {
        if (this.reconnectAttempts < this.maxReconnectAttempts && !this.intentionalClose) {
          this.attemptReconnect();
        } else {
          this.emit({
            state: 'ERROR',
            connected: false,
            errorMessage: 'Unable to restore voice connection. Please reconnect manually.',
          });
        }
      }
    }, delayMs);
  }

  private handleServerMessage(msg: LiveServerMessage): void {
    if (msg.setupComplete) {
      this.emit({
        state: this.snapshot.paused ? 'WAITING_FOR_FOLLOWUP' : 'LISTENING',
        connected: true,
        errorMessage: null,
      });
    }

    if (msg.sessionResumptionUpdate?.resumable && msg.sessionResumptionUpdate.newHandle) {
      this.resumptionHandle = msg.sessionResumptionUpdate.newHandle;
    }

    if (msg.goAway) {
      this.appendOrUpdateTranscript('system', 'Refreshing live voice connection…', true);
    }

    if (msg.toolCallCancellation?.ids) {
      for (const id of msg.toolCallCancellation.ids) {
        this.cancelledToolIds.add(id);
      }
    }

    if (msg.toolCall?.functionCalls?.length) {
      void this.handleToolCalls(msg.toolCall.functionCalls);
    }

    const sc = msg.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      this.audio.stopPlayback();
      this.speakingTurnOpen = false;
      this.finalizeRole('assistant');
      this.emit({ state: 'LISTENING', outputLevel: 0 });
    }

    if (sc.inputTranscription?.text) {
      this.appendOrUpdateTranscript('user', sc.inputTranscription.text, Boolean(sc.inputTranscription.finished));
      const latestUser = [...this.snapshot.transcript].reverse().find((t) => t.role === 'user');
      const fullUserText = latestUser?.text || sc.inputTranscription.text;
      const requestedLang = detectRequestedLanguageCommand(fullUserText);
      const patch: Partial<VoiceSessionSnapshot> = {};

      if (requestedLang && requestedLang !== this.snapshot.language) {
        saveVoiceLanguage(requestedLang);
        patch.language = requestedLang;
        patch.detectedLanguage = requestedLang;
        if (this.session && this.snapshot.connected) {
          try {
            const directive = getVoiceLanguageDirective(requestedLang);
            this.session.sendClientContent({
              turns: [{
                role: 'user',
                parts: [{
                  text: `MANDATORY LANGUAGE SWITCH: From this exact turn onward, respond ONLY in ${directive}. Do NOT speak or write in English.`,
                }],
              }],
              turnComplete: false,
            });
          } catch {
            // ignore if socket is transitioning
          }
        }
      } else {
        const det = detectLanguageFromText(fullUserText);
        if (det && this.snapshot.language === 'auto') {
          patch.detectedLanguage = det;
        }
      }

      if (this.snapshot.state === 'LISTENING' || this.snapshot.state === 'WAITING_FOR_FOLLOWUP') {
        patch.state = 'PROCESSING_REQUEST';
      }
      if (Object.keys(patch).length > 0) {
        this.emit(patch);
      }
    }

    if (sc.outputTranscription?.text) {
      this.appendOrUpdateTranscript('assistant', sc.outputTranscription.text, Boolean(sc.outputTranscription.finished));
    }

    if (sc.modelTurn?.parts?.length) {
      this.finalizeRole('user');
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data) {
          this.speakingTurnOpen = true;
          if (this.snapshot.state !== 'SPEAKING') {
            this.emit({ state: 'SPEAKING' });
          }
          if (!this.snapshot.paused) {
            this.audio.enqueuePcm24k(part.inlineData.data, part.inlineData.mimeType);
          }
        }
      }
    }

    if (sc.turnComplete) {
      this.speakingTurnOpen = false;
      this.finalizeRole('user');
      this.finalizeRole('assistant');
      if (!this.audio.isPlaying()) {
        this.emit({ state: 'WAITING_FOR_FOLLOWUP', outputLevel: 0 });
      }
    }
  }

  private async handleToolCalls(calls: Array<{ id?: string; name?: string; args?: Record<string, any> }>): Promise<void> {
    this.finalizeRole('user');
    const responses: Array<{ id: string; name: string; response: Record<string, any> }> = [];

    for (const fc of calls) {
      const id = fc.id || '';
      const name = fc.name || '';
      const args = fc.args || {};

      if (id && this.cancelledToolIds.has(id)) {
        this.cancelledToolIds.delete(id);
        continue;
      }

      const isInvestigation = name === 'investigate_claim_text' || name === 'get_investigation_details';
      this.emit({
        state: isInvestigation ? 'INVESTIGATING' : 'FETCHING_ANALYTICS',
        activeToolName: name,
      });

      try {
        const resp = await fetch('/api/voice/tool', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-voice-session-id': this.sessionId,
          },
          body: JSON.stringify({ toolName: name, arguments: args }),
        });
        const body = await resp.json().catch(() => ({}));

        if (id && this.cancelledToolIds.has(id)) {
          this.cancelledToolIds.delete(id);
          continue;
        }

        if (!resp.ok || !body?.ok) {
          responses.push({
            id,
            name,
            response: { error: body?.error || `Backend tool error (${resp.status})` },
          });
        } else {
          const evidence: VoiceAnalyticsEvidence = {
            id: `${name}-${Date.now()}`,
            toolName: name,
            arguments: args,
            result: body.result || {},
            receivedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          };
          const autoExpandDetails =
            name === 'get_investigation_details' || name === 'get_system_methodology_and_sources';
          this.emit({
            latestEvidence: evidence,
            evidenceHistory: [evidence, ...this.snapshot.evidenceHistory].slice(0, 8),
            detailedModeRequested: autoExpandDetails ? true : this.snapshot.detailedModeRequested,
          });
          const activeLang = this.snapshot.language;
          const responsePayload: Record<string, any> =
            activeLang && activeLang !== 'en' && activeLang !== 'auto'
              ? {
                  result: body.result,
                  _response_language: `CRITICAL: Deliver your spoken audio AND transcript strictly in ${getVoiceLanguageDirective(activeLang)}.`,
                }
              : { result: body.result };
          responses.push({
            id,
            name,
            response: responsePayload,
          });
        }
      } catch (err: any) {
        responses.push({
          id,
          name,
          response: { error: err?.message || 'Failed to reach TruthLens backend.' },
        });
      }
    }

    if (responses.length > 0 && this.session && this.snapshot.connected) {
      this.emit({ state: 'GENERATING_CONCLUSION', activeToolName: null });
      try {
        this.session.sendToolResponse({ functionResponses: responses });
      } catch (err) {
        console.warn('Failed to send tool response:', err);
      }
    } else {
      this.emit({ activeToolName: null });
    }
  }

  public sendTextMessage(text: string): void {
    const clean = text.trim();
    if (!clean || !this.session || !this.snapshot.connected) return;

    this.audio.stopPlayback();
    this.appendOrUpdateTranscript('user', clean, true);
    const requestedLang = detectRequestedLanguageCommand(clean);
    const det = detectLanguageFromText(clean);
    const nextLang = requestedLang || this.snapshot.language;
    if (requestedLang && requestedLang !== this.snapshot.language) {
      saveVoiceLanguage(requestedLang);
    }

    const wantsDetail = /\b(detail|details|methodology|method|explain|how did you|breakdown|विस्तार|बोलून|सांगा|తెలుప|వివరంగా)\b/i.test(clean);
    this.emit({
      state: 'PROCESSING_REQUEST',
      language: nextLang,
      detectedLanguage: requestedLang || (this.snapshot.language === 'auto' && det ? det : this.snapshot.detectedLanguage),
      detailedModeRequested: wantsDetail ? true : this.snapshot.detailedModeRequested,
    });

    const outgoingText =
      nextLang && nextLang !== 'en' && nextLang !== 'auto'
        ? `${clean}\n\n[SYSTEM REMINDER: Obey immediately — reply strictly in ${getVoiceLanguageDirective(nextLang)}.]`
        : clean;

    this.session.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: outgoingText }] }],
      turnComplete: true,
    });
  }

  public requestDetailedAnalytics(): void {
    this.emit({ detailedModeRequested: true });
    this.sendTextMessage('Yes, please explain the detailed analytics and the methodology behind this conclusion.');
  }

  public injectUploadedVerification(res: MediaVerificationResponse): void {
    const ext = res.extraction;
    const label = ext?.filename || ext?.input_kind || 'uploaded content';
    const verdictLabel =
      res.verdict === 'verified_factual_or_benign'
        ? 'Verified Factual / Non-Misinformation'
        : res.verdict === 'review_required'
          ? 'Review Required (Flagged Misinformation)'
          : 'Misinformation Flagged';

    const evidence: VoiceAnalyticsEvidence = {
      id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      toolName: 'investigate_claim_text',
      arguments: {
        source: label,
        input_kind: ext?.input_kind || 'file',
        authenticity_status: ext?.authenticity_status || 'uncertain',
      },
      result: res.voice_evidence || {
        verdict: verdictLabel,
        dropped: res.dropped,
        pipeline_result: res.pipeline_result,
      },
      receivedAt: new Date().toISOString(),
    };

    const nextHistory = [evidence, ...this.snapshot.evidenceHistory].slice(0, 8);
    const aiNote =
      ext?.authenticity_status === 'ai_generated_or_manipulated'
        ? ` · Authenticity: AI-generated/manipulated (${(ext.ai_indicators || []).slice(0, 2).join(', ') || 'synthetic indicators'})`
        : ext?.authenticity_status === 'authentic'
          ? ' · Authenticity: Authentic cues'
          : '';

    this.appendOrUpdateTranscript(
      'system',
      `Analyzed ${label} (${ext?.input_kind || 'media'}) -> ${verdictLabel}${aiNote}.`,
      true,
    );

    this.emit({
      latestEvidence: evidence,
      evidenceHistory: nextHistory,
      detailedModeRequested: true,
      activeToolName: null,
      state: this.snapshot.connected ? 'GENERATING_CONCLUSION' : this.snapshot.state,
    });

    if (this.session && this.snapshot.connected) {
      this.audio.stopPlayback();
      const det = ext?.detected_language ? detectLanguageFromText(ext.claim_to_verify || '') : null;
      if (this.snapshot.language === 'auto' && det) {
        this.emit({ detectedLanguage: det });
      }
      const prompt = [
        `The user uploaded "${label}" (${ext?.input_kind || 'media'}) into TruthLens.`,
        `Backend extraction method: ${ext?.extraction_method || 'multimodal_extractor'}.`,
        `Authenticity assessment: ${ext?.authenticity_status || 'uncertain'}${(ext?.ai_indicators || []).length ? ` (${ext.ai_indicators.slice(0, 3).join('; ')})` : ''}.`,
        `Extracted claim/content verified by the 4-agent TruthLens pipeline: "${(ext?.claim_to_verify || ext?.extracted_text || '').slice(0, 500)}".`,
        `Authoritative backend verdict: ${verdictLabel} (dropped_as_benign=${Boolean(res.dropped)}, claim_id=${res.claim_id || 'none'}).`,
        `Grounded backend summary: ${JSON.stringify(res.voice_evidence?.summary || res.pipeline_result || {}).slice(0, 1400)}`,
        'Speak a concise 2-3 sentence conclusion strictly grounded in these backend results (explicitly stating if it is factual/verified or misinformation, plus any AI-generation findings), and offer to explain the detailed analytics and methodology.',
      ].join('\n');

      this.session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: prompt }] }],
        turnComplete: true,
      });
    }
  }

  public setLanguage(code: string): void {
    saveVoiceLanguage(code);
    this.emit({ language: code, detectedLanguage: code === 'auto' ? this.snapshot.detectedLanguage : code });
    if (this.session && this.snapshot.connected) {
      const instruction =
        code === 'auto'
          ? 'Switch to automatic language detection and match whichever language (and native script) I genuinely speak next (treat English spoken with any accent as English).'
          : `MANDATORY LANGUAGE SWITCH: From this exact moment onward, speak AND print all transcripts ONLY in ${getVoiceLanguageDirective(code)}. Do NOT fall back to English even when tool results are in English JSON.`;
      this.session.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: instruction }] }],
        turnComplete: true,
      });
    }
  }

  public toggleMute(): void {
    const next = !this.snapshot.muted;
    this.audio.setMuted(next);
    if (next && this.session && this.snapshot.connected) {
      try {
        this.session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {}
    }
    this.emit({ muted: next });
  }

  public togglePause(): void {
    const next = !this.snapshot.paused;
    this.audio.setPaused(next);
    if (next && this.session && this.snapshot.connected) {
      try {
        this.session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {}
    }
    this.emit({
      paused: next,
      state: next ? 'WAITING_FOR_FOLLOWUP' : this.snapshot.connected ? 'LISTENING' : this.snapshot.state,
    });
  }

  public interruptPlayback(): void {
    this.audio.stopPlayback();
    this.speakingTurnOpen = false;
    if (this.snapshot.connected) {
      this.emit({ state: 'LISTENING', outputLevel: 0 });
    }
  }

  public resetConversation(): void {
    this.audio.stopPlayback();
    this.speakingTurnOpen = false;
    this.emit({
      transcript: [],
      latestEvidence: null,
      evidenceHistory: [],
      detailedModeRequested: false,
      activeToolName: null,
      outputLevel: 0,
      state: this.snapshot.connected
        ? this.snapshot.paused
          ? 'WAITING_FOR_FOLLOWUP'
          : 'LISTENING'
        : this.snapshot.state,
    });
  }

  public loadConversation(
    transcript: VoiceTranscriptEntry[],
    latestEvidence: VoiceAnalyticsEvidence | null = null,
    evidenceHistory: VoiceAnalyticsEvidence[] = [],
  ): void {
    this.audio.stopPlayback();
    this.speakingTurnOpen = false;
    this.emit({
      transcript: transcript.slice(-80),
      latestEvidence,
      evidenceHistory: evidenceHistory.slice(0, 8),
      detailedModeRequested: Boolean(latestEvidence),
      activeToolName: null,
      outputLevel: 0,
    });
  }

  public async endSession(): Promise<void> {
    this.intentionalClose = true;
    this.speakingTurnOpen = false;
    try {
      this.session?.close();
    } catch {}
    this.session = null;

    await this.audio.dispose();
    this.hasMicCapture = false;

    if (this.sessionId) {
      fetch('/api/voice/session/close', {
        method: 'POST',
        headers: { 'x-voice-session-id': this.sessionId },
      }).catch(() => {});
      this.sessionId = '';
    }

    this.emit({
      state: 'IDLE',
      connected: false,
      muted: false,
      paused: false,
      inputLevel: 0,
      outputLevel: 0,
      activeToolName: null,
    });
  }
}
