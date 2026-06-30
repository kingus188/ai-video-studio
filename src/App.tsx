/**
 * Preview-led Text to Video workflow for Agnes Video Studio.
 *
 * This screen implements the selected prototype with React Router-compatible
 * React, Tailwind CSS, TanStack Store/Query, Radix UI, Floating UI, Framer
 * Motion, Lexical, Shiki, react-intl, and the existing Tauri command boundary.
 */

import * as Dialog from "@radix-ui/react-dialog";
import * as Select from "@radix-ui/react-select";
import { useFloating, offset, flip, shift, FloatingPortal } from "@floating-ui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useStore } from "@tanstack/react-store";
import { AnimatePresence, motion } from "framer-motion";
import { $createParagraphNode, $createTextNode, $getRoot, EditorState } from "lexical";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { useEffect, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import jsonLanguage from "@shikijs/langs/json";
import githubDarkTheme from "@shikijs/themes/github-dark";
import agnesIconUrl from "@/assets/agnes-ai-video-icon.png";
import { generateAgnesVideo, loadProviderConfig, saveProviderConfig } from "@/lib/desktop-ipc";
import {
  aspectRatioLabel,
  aspectRatios,
  durations,
  frameCount,
  frameRates,
  qualities,
  studioStore,
  updateStudioState,
} from "@/state/studio-store";
import type { GenerateVideoInput, ProviderConfig, VideoGenerationResult } from "@/types/agnes";

const DEFAULT_CONFIG: ProviderConfig = {
  api_key: "",
  base_url: "https://apihub.agnes-ai.com",
  model: "agnes-video-v2.0",
};

const DEFAULT_PROMPT =
  "一艘小红色纸船轻轻漂浮在清澈的池塘上，清晨的柔和光线，水面泛起细微涟漪，极简自然运动。";

const PROMPT_CHIPS = [
  { group: "主体", value: "小红纸船" },
  { group: "镜头", value: "中景" },
  { group: "光线", value: "清晨柔光" },
  { group: "运动", value: "轻微漂动" },
  { group: "风格", value: "极简自然" },
] as const;

type StatusTone = "info" | "ok" | "error";

interface LogEntry {
  id: number;
  time: string;
  text: string;
  tone: StatusTone;
}

/** Renders the routed Text to Video screen. */
export function App() {
  const intl = useIntl();
  const studio = useStore(studioStore);
  const [config, setConfig] = useState<ProviderConfig>(DEFAULT_CONFIG);
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [result, setResult] = useState<VideoGenerationResult | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: StatusTone }>({ text: "就绪", tone: "ok" });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [highlightedPayload, setHighlightedPayload] = useState("");

  const providerQuery = useQuery({
    queryKey: ["provider-config"],
    queryFn: async () => {
      try {
        return await loadProviderConfig();
      } catch (error) {
        if (isTauriPreviewUnavailable(error)) {
          return DEFAULT_CONFIG;
        }
        throw error;
      }
    },
  });

  useEffect(() => {
    if (providerQuery.data) {
      setConfig(providerQuery.data);
    }
  }, [providerQuery.data]);

  const saveMutation = useMutation({
    mutationFn: saveProviderConfig,
    onSuccess: (savedConfig) => {
      setConfig(savedConfig);
      setStatus({ text: "配置已保存", tone: "ok" });
      addLog("模型与连接配置已保存", "ok");
    },
    onError: (error) => {
      const text = errorMessage(error);
      setStatus({ text, tone: "error" });
      addLog(text, "error");
    },
  });

  const generateMutation = useMutation({
    mutationFn: generateAgnesVideo,
    onMutate: () => {
      setStatus({ text: "任务提交中", tone: "info" });
      addLog("文本生成视频任务已创建", "info");
    },
    onSuccess: (generatedResult) => {
      setStatus({ text: "生成完成", tone: "ok" });
      addLog("视频生成完成，可在预览舞台查看", "ok");
      setResult(generatedResult);
    },
    onError: (error) => {
      const text = errorMessage(error);
      setStatus({ text, tone: "error" });
      addLog(text, "error");
    },
  });

  const currentAspectRatio = aspectRatioLabel(studio);
  const currentFrameCount = frameCount(studio);
  const payloadPreview = useMemo(() => {
    return {
      model: config.model,
      prompt,
      width: studio.width,
      height: studio.height,
      num_frames: currentFrameCount,
      frame_rate: studio.frameRate,
    };
  }, [config.model, currentFrameCount, prompt, studio.frameRate, studio.height, studio.width]);

  useEffect(() => {
    let cancelled = false;

    highlightJson(JSON.stringify(payloadPreview, null, 2)).then((html) => {
      if (!cancelled) {
        setHighlightedPayload(html);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [payloadPreview]);

  /** Appends an event to the run log shown in the right inspector. */
  function addLog(text: string, tone: StatusTone = "info") {
    setLogs((current) => [
      {
        id: Date.now() + Math.random(),
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        text,
        tone,
      },
      ...current,
    ]);
  }

  /** Starts generation using the current prompt, settings, and provider config. */
  function handleGenerate() {
    const input: GenerateVideoInput = {
      config: gatherConfig(config),
      prompt: prompt.trim(),
      width: studio.width,
      height: studio.height,
      num_frames: currentFrameCount,
      frame_rate: studio.frameRate,
      negative_prompt: studio.negativePrompt.trim(),
    };

    generateMutation.mutate(input);
  }

  return (
    <main className="grid h-screen min-h-[760px] grid-cols-[292px_minmax(640px,1fr)_332px] grid-rows-[minmax(0,1fr)_50px] overflow-hidden bg-agnes-canvas/90 text-agnes-ink">
      <StudioRail />

      <section className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-5 px-6 py-7" aria-label="文本生成视频工作台">
        <header className="flex items-start justify-between gap-5">
          <div>
            <h1 className="text-3xl font-extrabold text-agnes-strong">{intl.formatMessage({ id: "workflow.textToVideo" })}</h1>
            <p className="mt-1 text-sm text-agnes-muted">{intl.formatMessage({ id: "workflow.subtitle" })}</p>
          </div>
          <div className="flex gap-3">
            <PromptAssistant />
            <button type="button" className="control-button" onClick={() => setPrompt("")}>
              清空
            </button>
          </div>
        </header>

        <div className="grid min-h-0 grid-rows-[minmax(360px,1fr)_auto] gap-5">
          <motion.section
            className="panel-surface min-h-0 p-3"
            aria-label="视频预览"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24 }}
          >
            <div className="grid h-full min-h-[360px] overflow-hidden rounded-agnes border border-agnes-line bg-black/30">
              <PreviewStage isGenerating={generateMutation.isPending} result={result} />
            </div>
          </motion.section>

          <PromptDock
            prompt={prompt}
            onPromptChange={setPrompt}
            isGenerating={generateMutation.isPending}
            onGenerate={handleGenerate}
            promptLength={prompt.trim().length}
          />
        </div>
      </section>

      <Inspector
        config={config}
        status={status}
        logs={logs}
        currentAspectRatio={currentAspectRatio}
        frameCount={currentFrameCount}
        highlightedPayload={highlightedPayload}
        onConfigChange={(field, value) => setConfig((current) => ({ ...current, [field]: value }))}
        onSaveConfig={() => saveMutation.mutate(gatherConfig(config))}
        onClearLogs={() => setLogs([])}
      />

      <footer className="col-start-2 flex items-center gap-10 border-t border-agnes-line px-6 text-xs text-agnes-muted">
        <span>
          服务器状态 <strong className="ml-1 text-emerald-300">正常</strong>
        </span>
        <span>
          今日生成 <strong className="ml-1 text-agnes-strong">12 / 200</strong>
        </span>
        <span>
          积分余额 <strong className="ml-1 text-agnes-strong">1,240</strong>
        </span>
        <button type="button" className="control-button ml-auto min-h-8 px-3 text-xs">
          帮助中心
        </button>
      </footer>
    </main>
  );
}

/** Renders the left product navigation rail from the selected prototype. */
function StudioRail() {
  return (
    <aside className="col-start-1 row-span-2 grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-7 border-r border-agnes-line bg-agnes-rail px-5 py-6">
      <div className="flex items-center gap-3">
        <AppLogo className="size-9" />
        <div>
          <h2 className="m-0 text-lg font-extrabold text-agnes-strong">Agnes Video Studio</h2>
          <p className="mt-1 text-xs text-agnes-muted">AI Video Creation</p>
        </div>
      </div>

      <nav className="grid content-start gap-7 overflow-y-auto" aria-label="主导航">
        <RailGroup title="创作" items={["Text to Video", "Image to Video", "我的素材"]} active="Text to Video" />
        <RailGroup title="任务" items={["任务队列", "历史记录"]} badges={{ 任务队列: "2", 历史记录: "12" }} />
        <RailGroup title="设置" items={["模型与渲染设置", "系统设置"]} />
      </nav>

      <button type="button" className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-agnes border border-agnes-line bg-agnes-raised px-3 text-left">
        <AppLogo className="size-9" />
        <span>
          <strong className="block text-sm text-agnes-strong">Agnes Creator</strong>
          <em className="mt-1 block text-xs not-italic text-indigo-200">专业版</em>
        </span>
        <span aria-hidden="true">›</span>
      </button>
    </aside>
  );
}

/** Renders the shared Agnes product icon used in the desktop UI chrome. */
function AppLogo({ className }: { className: string }) {
  return <img src={agnesIconUrl} alt="" aria-hidden="true" className={`${className} shrink-0 rounded-agnes object-contain`} />;
}

/** Renders one navigation group in the left rail. */
function RailGroup({ title, items, active, badges }: { title: string; items: string[]; active?: string; badges?: Record<string, string> }) {
  return (
    <section className="grid gap-2">
      <h3 className="m-0 text-xs font-bold text-slate-300">{title}</h3>
      <div className="grid gap-2">
        {items.map((item) => (
          <button
            type="button"
            className={`flex min-h-11 items-center justify-between rounded-agnes border px-4 text-left transition ${
              item === active
                ? "border-agnes-blue/40 bg-agnes-blue/15 text-agnes-strong"
                : "border-transparent text-slate-300 hover:border-agnes-line hover:bg-agnes-soft/60"
            }`}
            key={item}
          >
            <span>{item}</span>
            {badges?.[item] ? <em className="rounded-full border border-agnes-warm/60 px-2 text-xs not-italic text-amber-200">{badges[item]}</em> : null}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Renders the large video preview stage and its empty/generated states. */
function PreviewStage({ isGenerating, result }: { isGenerating: boolean; result: VideoGenerationResult | null }) {
  const videoUrl = result?.video_url ?? "";

  return (
    <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_54px]">
      {videoUrl ? (
        <video className="h-full w-full bg-black object-contain" controls src={videoUrl} />
      ) : (
        <div className="grid place-items-center bg-[radial-gradient(circle_at_center,rgba(46,125,246,0.16),transparent_42%)] px-6 text-center">
          <div className="max-w-xl">
            <div className="mx-auto mb-5 grid size-20 place-items-center rounded-2xl border border-dashed border-slate-400/30 text-2xl text-slate-300">▶</div>
            <h2 className="m-0 text-3xl font-extrabold text-agnes-strong">{isGenerating ? "正在生成视频" : "等待第一条视频"}</h2>
            <p className="mt-3 text-sm leading-7 text-agnes-muted">
              {isGenerating ? "任务已提交，生成完成后会自动出现在这里。" : "在下方输入创意描述，选择参数，然后点击“生成视频”。"}
            </p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-[auto_auto_minmax(90px,1fr)_auto_auto] items-center gap-4 border-t border-agnes-line bg-black/40 px-5 text-sm text-slate-300">
        <span className="h-0 w-0 border-y-[10px] border-l-[15px] border-y-transparent border-l-white" aria-hidden="true" />
        <span>00:00 / 00:00</span>
        <span className="h-1 rounded-full bg-white/20" />
        <span>音量</span>
        <span>全屏</span>
      </div>
    </div>
  );
}

interface PromptDockProps {
  prompt: string;
  promptLength: number;
  isGenerating: boolean;
  onPromptChange: (value: string) => void;
  onGenerate: () => void;
}

/** Renders the Lexical prompt dock and generation controls below the preview. */
function PromptDock({ prompt, promptLength, isGenerating, onPromptChange, onGenerate }: PromptDockProps) {
  const intl = useIntl();

  return (
    <section className="panel-surface relative z-10 grid gap-4 p-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="m-0 text-lg font-bold text-agnes-strong">创意描述</h2>
          <p className="mt-1 text-xs text-agnes-muted">{promptLength} / 2000</p>
        </div>
        <button type="button" className="control-button">
          优化提示词
        </button>
      </div>

      <PromptEditor value={prompt} onChange={onPromptChange} />

      <div className="grid grid-cols-[repeat(5,minmax(110px,1fr))_44px] gap-3">
        {PROMPT_CHIPS.map((chip) => (
          <button type="button" className="min-h-14 rounded-agnes border border-agnes-line bg-agnes-soft/70 px-3 text-left text-sm" key={`${chip.group}-${chip.value}`}>
            <span className="mb-1 block text-xs text-agnes-muted">{chip.group}</span>
            {chip.value}
          </button>
        ))}
        <button type="button" className="rounded-agnes border border-agnes-line bg-black/20 text-agnes-muted">
          +
        </button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-3">
          <button type="button" className="control-button">
            随机灵感
          </button>
          <button type="button" className="control-button">
            推荐提示词
          </button>
        </div>
        <button
          type="button"
          className="min-h-14 min-w-56 rounded-agnes bg-gradient-to-br from-agnes-cyan via-agnes-blue to-agnes-violet px-7 text-base font-extrabold text-white shadow-lg shadow-blue-950/40 disabled:cursor-not-allowed disabled:opacity-55"
          disabled={isGenerating || prompt.trim().length === 0}
          onClick={onGenerate}
        >
          {intl.formatMessage({ id: isGenerating ? "action.generating" : "action.generate" })}
        </button>
      </div>
    </section>
  );
}

/** Wraps Lexical plain text editing with a stable product contract. */
function PromptEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <LexicalComposer
      initialConfig={{
        namespace: "AgnesPromptEditor",
        onError(error) {
          throw error;
        },
        editorState() {
          const root = $getRoot();
          const paragraph = $createParagraphNode();
          paragraph.append($createTextNode(value));
          root.clear();
          root.append(paragraph);
        },
      }}
    >
      <PlainTextPlugin
        contentEditable={<ContentEditable className="lexical-editor" aria-label="正向提示词" />}
        placeholder={<div className="-mt-24 px-4 text-sm text-agnes-muted">描述主体、镜头、光线、运动和风格。</div>}
        ErrorBoundary={LexicalErrorBoundary}
      />
      <HistoryPlugin />
      <OnChangePlugin
        onChange={(editorState: EditorState) => {
          editorState.read(() => onChange($getRoot().getTextContent().slice(0, 2000)));
        }}
      />
    </LexicalComposer>
  );
}

interface InspectorProps {
  config: ProviderConfig;
  status: { text: string; tone: StatusTone };
  logs: LogEntry[];
  currentAspectRatio: string;
  frameCount: number;
  highlightedPayload: string;
  onConfigChange: (field: keyof ProviderConfig, value: string) => void;
  onSaveConfig: () => void;
  onClearLogs: () => void;
}

/** Renders creator settings, task status, logs, and advanced provider dialog. */
function Inspector({
  config,
  status,
  logs,
  currentAspectRatio,
  frameCount,
  highlightedPayload,
  onConfigChange,
  onSaveConfig,
  onClearLogs,
}: InspectorProps) {
  const studio = useStore(studioStore);

  return (
    <aside className="col-start-3 row-span-2 grid min-h-0 grid-rows-[auto_auto_auto_minmax(0,1fr)] gap-4 border-l border-agnes-line bg-agnes-rail/90 p-4 pt-7">
      <div className="flex min-h-10 items-center justify-between">
        <h2 className="m-0 text-lg font-bold text-agnes-strong">渲染设置</h2>
        <SettingsDialog config={config} onConfigChange={onConfigChange} onSaveConfig={onSaveConfig} />
      </div>

      <section className="panel-surface grid gap-4 p-4">
        <SettingBlock label="画幅" value={`${currentAspectRatio}（横屏）`}>
          <SegmentedControl
            options={aspectRatios.map((ratio) => ratio.label)}
            value={currentAspectRatio}
            onSelect={(label) => {
              const selected = aspectRatios.find((ratio) => ratio.label === label);
              if (selected) {
                updateStudioState({ width: selected.width, height: selected.height });
              }
            }}
          />
        </SettingBlock>
        <SettingBlock label="时长" value={`${studio.duration} 秒`}>
          <SegmentedControl options={durations.map((duration) => `${duration}s`)} value={`${studio.duration}s`} onSelect={(value) => updateStudioState({ duration: safeInteger(value) })} />
        </SettingBlock>
        <SettingBlock label="帧率" value={`${studio.frameRate} FPS`}>
          <SegmentedControl options={frameRates.map((rate) => String(rate))} value={String(studio.frameRate)} onSelect={(value) => updateStudioState({ frameRate: safeInteger(value) })} />
        </SettingBlock>
        <SettingBlock label="质量" value={studio.quality}>
          <SegmentedControl options={[...qualities]} value={studio.quality} onSelect={(value) => updateStudioState({ quality: value as typeof studio.quality })} />
        </SettingBlock>
        <ModelSelect value={config.model} onChange={(value) => onConfigChange("model", value)} />
      </section>

      <section className="panel-surface grid gap-3 p-4">
        <h3 className="m-0 text-lg font-bold text-agnes-strong">状态概览</h3>
        <SummaryRow label="模式" value="Text to Video" />
        <SummaryRow label="预计时长" value="约 2-4 分钟" />
        <SummaryRow label="帧数" value={`${frameCount}`} />
        <SummaryRow label="预计完成" value={status.tone === "info" ? "处理中" : "--"} />
        <p className={`border-t border-agnes-line pt-3 text-xs leading-6 ${status.tone === "error" ? "text-red-300" : status.tone === "ok" ? "text-emerald-300" : "text-amber-300"}`}>
          {status.text}
        </p>
      </section>

      <section className="panel-surface grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] gap-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="m-0 text-lg font-bold text-agnes-strong">运行日志</h3>
          <button type="button" className="control-button min-h-8 px-3 text-xs" onClick={onClearLogs}>
            清空
          </button>
        </div>
        {highlightedPayload ? <div className="max-h-36 overflow-hidden" dangerouslySetInnerHTML={{ __html: highlightedPayload }} /> : null}
        <ol className="grid content-start gap-3 overflow-y-auto pl-4 text-xs">
          <AnimatePresence initial={false}>
            {logs.length > 0 ? (
              logs.map((entry) => (
                <motion.li
                  className={`relative grid gap-1 before:absolute before:-left-4 before:top-1 before:size-2 before:rounded-full ${
                    entry.tone === "error" ? "before:bg-red-400" : entry.tone === "ok" ? "before:bg-emerald-400" : "before:bg-agnes-blue"
                  }`}
                  key={entry.id}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                >
                  <time className="text-agnes-muted">{entry.time}</time>
                  <span>{entry.text}</span>
                </motion.li>
              ))
            ) : (
              <li className="text-agnes-muted">等待任务开始</li>
            )}
          </AnimatePresence>
        </ol>
      </section>
    </aside>
  );
}

/** Renders one setting row with its current value and nested control. */
function SettingBlock({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 border-b border-agnes-line pb-4 last:border-b-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-agnes-muted">{label}</span>
        <strong className="text-sm text-agnes-strong">{value}</strong>
      </div>
      {children}
    </div>
  );
}

/** Renders compact mutually exclusive choices for render settings. */
function SegmentedControl({ options, value, onSelect }: { options: string[]; value: string; onSelect: (value: string) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {options.map((option) => (
        <button type="button" className="segmented-button" data-active={option === value} key={option} onClick={() => onSelect(option)}>
          {option}
        </button>
      ))}
    </div>
  );
}

/** Renders the Radix model selector used by the inspector. */
function ModelSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-2 text-sm text-agnes-muted">
      模型
      <Select.Root value={value} onValueChange={onChange}>
        <Select.Trigger className="flex min-h-10 items-center justify-between rounded-md border border-agnes-line bg-black/25 px-3 text-left text-agnes-ink">
          <Select.Value />
          <Select.Icon>⌄</Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="z-30 rounded-agnes border border-agnes-line bg-agnes-raised p-1 text-agnes-ink shadow-agnes">
            <Select.Viewport>
              {["agnes-video-v2.0", "agnes-video-v2.0-fast", "agnes-video-v2.0-hq"].map((model) => (
                <Select.Item className="cursor-pointer rounded-md px-3 py-2 text-sm outline-none hover:bg-agnes-soft" value={model} key={model}>
                  <Select.ItemText>{model}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </label>
  );
}

/** Renders a Radix Dialog for credentials and advanced settings. */
function SettingsDialog({
  config,
  onConfigChange,
  onSaveConfig,
}: {
  config: ProviderConfig;
  onConfigChange: (field: keyof ProviderConfig, value: string) => void;
  onSaveConfig: () => void;
}) {
  const studio = useStore(studioStore);

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button type="button" className="control-button">
          设置
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/65" />
        <Dialog.Content className="panel-surface fixed left-1/2 top-1/2 z-50 grid w-[min(560px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-4 p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="m-0 text-xl font-bold text-agnes-strong">模型与连接设置</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-agnes-muted">API 凭据只在需要调整时出现，避免干扰创作流程。</Dialog.Description>
            </div>
            <Dialog.Close className="control-button min-h-8 px-3 text-xs">关闭</Dialog.Close>
          </div>
          <FormField label="API Key" value={config.api_key} type="password" onChange={(value) => onConfigChange("api_key", value)} />
          <FormField label="Base URL" value={config.base_url} type="url" onChange={(value) => onConfigChange("base_url", value)} />
          <FormField label="Model" value={config.model} onChange={(value) => onConfigChange("model", value)} />
          <label className="grid gap-2 text-sm text-agnes-muted">
            负面提示词
            <textarea
              className="min-h-24 rounded-agnes border border-agnes-line bg-black/25 px-3 py-2 text-agnes-ink"
              value={studio.negativePrompt}
              onChange={(event) => updateStudioState({ negativePrompt: event.target.value })}
            />
          </label>
          <button type="button" className="ml-auto min-h-12 min-w-40 rounded-agnes bg-gradient-to-br from-agnes-cyan via-agnes-blue to-agnes-violet font-extrabold text-white" onClick={onSaveConfig}>
            保存配置
          </button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Renders a labelled input inside the settings dialog. */
function FormField({ label, value, type = "text", onChange }: { label: string; value: string; type?: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-2 text-sm text-agnes-muted">
      {label}
      <input className="min-h-10 rounded-md border border-agnes-line bg-black/25 px-3 text-agnes-ink" type={type} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

/** Renders a Floating UI prompt helper near the header action. */
function PromptAssistant() {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "bottom-end",
    middleware: [offset(8), flip(), shift()],
  });

  return (
    <>
      <button type="button" className="control-button" ref={refs.setReference} onClick={() => setOpen((current) => !current)}>
        导入提示词
      </button>
      {open ? (
        <FloatingPortal>
          <div ref={refs.setFloating} style={floatingStyles} className="z-50 w-72 rounded-agnes border border-agnes-line bg-agnes-raised p-4 text-sm text-agnes-ink shadow-agnes">
            <strong className="block text-agnes-strong">提示词助手</strong>
            <p className="mt-2 leading-6 text-agnes-muted">把主体、镜头、光线、运动和风格拆开描述，生成结果会更稳定。</p>
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
}

/** Renders one labelled status row. */
function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-agnes-muted">{label}</span>
      <strong className="text-sm text-agnes-strong">{value}</strong>
    </div>
  );
}

/** Trims provider fields into the Rust struct shape expected by IPC. */
function gatherConfig(config: ProviderConfig): ProviderConfig {
  return {
    api_key: config.api_key.trim(),
    base_url: config.base_url.trim(),
    model: config.model.trim(),
  };
}

/** Converts form-like values into integers without leaking NaN through IPC. */
function safeInteger(value: number | string): number {
  return Number.parseInt(String(value), 10) || 0;
}

/** Normalizes command errors into a visible status string for the renderer. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "请求失败");
}

/** Detects local browser previews where Tauri's invoke bridge is unavailable. */
function isTauriPreviewUnavailable(error: unknown): boolean {
  return errorMessage(error).includes("reading 'invoke'");
}

const jsonHighlighter = createHighlighterCore({
  themes: [githubDarkTheme],
  langs: [jsonLanguage],
  engine: createJavaScriptRegexEngine(),
});

/** Highlights the request preview with Shiki's narrow JSON-only highlighter. */
async function highlightJson(source: string): Promise<string> {
  const highlighter = await jsonHighlighter;
  return highlighter.codeToHtml(source, {
    lang: "json",
    theme: "github-dark",
  });
}
