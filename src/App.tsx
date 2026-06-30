/**
 * Preview-led Text to Video workflow for Agnes Video Studio.
 *
 * This screen implements the selected prototype with React Router-compatible
 * React, Tailwind CSS, TanStack Store/Query, Radix UI, Floating UI, Framer
 * Motion, Lexical, react-intl, and the existing Tauri command boundary.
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
import { useEffect, useState, type ReactNode } from "react";
import { useIntl } from "react-intl";
import agnesIconUrl from "@/assets/agnes-ai-video-icon.png";
import { generateAgnesVideo, listVideoRuns, listenGenerationStatus, loadProviderConfig, saveProviderConfig } from "@/lib/desktop-ipc";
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
import type { GenerateVideoInput, ProviderConfig, VideoGenerationResult, VideoRunRecord } from "@/types/agnes";

const DEFAULT_CONFIG: ProviderConfig = {
  api_key: "",
  base_url: "https://apihub.agnes-ai.com",
  model: "agnes-video-v2.0",
};

const PROVIDER_PRESETS = [
  {
    id: "agnes-api-hub",
    label: "Agnes API Hub",
    base_url: DEFAULT_CONFIG.base_url,
    model: DEFAULT_CONFIG.model,
  },
  {
    id: "custom-compatible",
    label: "自定义兼容接口",
    base_url: "",
    model: "",
  },
] as const;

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
type ActiveView = "studio" | "history";
type HistoryFilter = "all" | "completed" | "failed" | "running";
type ProviderPresetId = (typeof PROVIDER_PRESETS)[number]["id"];
type SaveConfigStatus = "idle" | "saving" | "saved" | "error";

/** Renders the routed Text to Video screen. */
export function App() {
  const intl = useIntl();
  const studio = useStore(studioStore);
  const [config, setConfig] = useState<ProviderConfig>(DEFAULT_CONFIG);
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [result, setResult] = useState<VideoGenerationResult | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: StatusTone }>({ text: "就绪", tone: "ok" });
  const [activeView, setActiveView] = useState<ActiveView>("studio");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");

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

  useEffect(() => {
    let mounted = true;
    let unlisten: (() => void) | undefined;

    listenGenerationStatus((payload) => {
      if (mounted && payload.message.trim()) {
        setStatus({ text: payload.message, tone: "info" });
      }
    })
      .then((cleanup) => {
        unlisten = cleanup;
      })
      .catch((error) => {
        if (!isTauriPreviewUnavailable(error)) {
          console.warn("Failed to listen for Agnes status events", error);
        }
      });

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  const runHistoryQuery = useQuery({
    queryKey: ["video-runs", 100],
    queryFn: async () => {
      try {
        return await listVideoRuns(100);
      } catch (error) {
        if (isTauriPreviewUnavailable(error)) {
          return [];
        }
        throw error;
      }
    },
  });

  const saveMutation = useMutation({
    mutationFn: saveProviderConfig,
    onSuccess: (savedConfig) => {
      setConfig(savedConfig);
      setStatus({ text: "配置已保存", tone: "ok" });
    },
    onError: (error) => {
      const text = errorMessage(error);
      setStatus({ text, tone: "error" });
    },
  });

  const saveConfigStatus: SaveConfigStatus = saveMutation.isPending ? "saving" : saveMutation.isError ? "error" : saveMutation.isSuccess ? "saved" : "idle";
  const saveConfigError = saveMutation.isError ? errorMessage(saveMutation.error) : "";

  const generateMutation = useMutation({
    mutationFn: generateAgnesVideo,
    onMutate: () => {
      setResult(null);
      setStatus({ text: "正在创建 Agnes 视频任务", tone: "info" });
    },
    onSuccess: (generatedResult) => {
      setStatus({ text: "生成完成", tone: "ok" });
      setResult(generatedResult);
    },
    onError: (error) => {
      const text = errorMessage(error);
      setStatus({ text, tone: "error" });
    },
    onSettled: () => {
      runHistoryQuery.refetch();
    },
  });

  const currentAspectRatio = aspectRatioLabel(studio);
  const currentFrameCount = frameCount(studio);
  const runRecords = runHistoryQuery.data ?? [];
  const recentRuns = runRecords.slice(0, 5);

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

  /** Updates provider fields and clears stale save feedback after user edits. */
  function handleConfigChange(field: keyof ProviderConfig, value: string) {
    if (!saveMutation.isPending) {
      saveMutation.reset();
    }

    setConfig((current) => ({ ...current, [field]: value }));
  }

  /** Applies a selected history record to the visible preview or status area. */
  function handleRunSelect(record: VideoRunRecord) {
    if (record.status === "completed" && record.video_url) {
      setResult({
        status: record.status,
        video_id: record.video_id ?? "",
        task_id: record.task_id ?? "",
        video_url: record.video_url,
      });
      setStatus({ text: "已载入历史视频", tone: "ok" });
      setActiveView("studio");
      return;
    }

    if (record.status === "failed") {
      setStatus({ text: record.error_message || "任务失败，未返回错误详情", tone: "error" });
      return;
    }

    setStatus({ text: "该历史记录暂无可预览视频", tone: "info" });
  }

  return (
    <main className="grid h-dvh grid-cols-1 overflow-y-auto overflow-x-hidden bg-agnes-canvas/90 text-agnes-ink xl:h-screen xl:min-h-[760px] xl:grid-cols-[292px_minmax(640px,1fr)_332px] xl:overflow-hidden">
      <StudioRail className="hidden xl:grid" activeView={activeView} historyCount={runRecords.length} onViewChange={setActiveView} />

      <section className="grid min-h-0 grid-rows-[auto_auto] gap-4 px-4 py-5 md:px-6 md:py-7 xl:grid-rows-[auto_minmax(0,1fr)] xl:gap-5" aria-label="文本生成视频工作台">
        <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between md:gap-5">
          <div>
            <h1 className="text-2xl font-extrabold text-agnes-strong sm:text-3xl">{activeView === "history" ? "历史记录" : intl.formatMessage({ id: "workflow.textToVideo" })}</h1>
            <p className="mt-1 text-sm text-agnes-muted">{activeView === "history" ? "查看最近和历史生成任务" : intl.formatMessage({ id: "workflow.subtitle" })}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <ResponsivePanelDialog label="菜单" title="导航菜单" side="left">
              <StudioRail className="h-full border-r-0" activeView={activeView} historyCount={runRecords.length} onViewChange={setActiveView} />
            </ResponsivePanelDialog>
            <ResponsivePanelDialog label="参数" title="参数与任务" side="right">
              <Inspector
                className="h-full border-l-0 p-0 pt-0"
                config={config}
                status={status}
                recentRuns={recentRuns}
                isRefreshing={runHistoryQuery.isFetching}
                saveStatus={saveConfigStatus}
                saveError={saveConfigError}
                currentAspectRatio={currentAspectRatio}
                frameCount={currentFrameCount}
                onConfigChange={handleConfigChange}
                onSaveConfig={() => saveMutation.mutate(gatherConfig(config))}
                onRefreshHistory={() => runHistoryQuery.refetch()}
                onRunSelect={handleRunSelect}
              />
            </ResponsivePanelDialog>
            {activeView === "studio" ? (
              <>
                <PromptAssistant />
                <button type="button" className="control-button" onClick={() => setPrompt("")}>
                  清空
                </button>
              </>
            ) : null}
          </div>
        </header>

        {activeView === "studio" ? (
          <div className="grid min-h-0 gap-4 xl:grid-rows-[minmax(360px,1fr)_auto] xl:gap-5">
            <motion.section
              className="workspace-surface min-h-[320px] p-3 sm:min-h-[400px] xl:min-h-0"
              aria-label="视频预览"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24 }}
            >
              <div className="grid h-full min-h-[280px] overflow-hidden rounded-agnes border border-agnes-line bg-black/30 sm:min-h-[360px]">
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
        ) : (
          <HistoryView
            records={runRecords}
            filter={historyFilter}
            isLoading={runHistoryQuery.isLoading}
            onFilterChange={setHistoryFilter}
            onRefresh={() => runHistoryQuery.refetch()}
            onRunSelect={handleRunSelect}
          />
        )}
      </section>

      <Inspector
        className="hidden xl:grid"
        config={config}
        status={status}
        recentRuns={recentRuns}
        isRefreshing={runHistoryQuery.isFetching}
        saveStatus={saveConfigStatus}
        saveError={saveConfigError}
        currentAspectRatio={currentAspectRatio}
        frameCount={currentFrameCount}
        onConfigChange={handleConfigChange}
        onSaveConfig={() => saveMutation.mutate(gatherConfig(config))}
        onRefreshHistory={() => runHistoryQuery.refetch()}
        onRunSelect={handleRunSelect}
      />

    </main>
  );
}

/** Renders the left product navigation rail from the selected prototype. */
function StudioRail({
  className = "",
  activeView,
  historyCount,
  onViewChange,
}: {
  className?: string;
  activeView: ActiveView;
  historyCount: number;
  onViewChange: (view: ActiveView) => void;
}) {
  const activeItem = activeView === "history" ? "历史记录" : "Text to Video";

  return (
    <aside className={`col-start-1 grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-7 border-r border-agnes-line bg-agnes-rail px-5 py-6 ${className}`}>
      <div className="flex items-center gap-3">
        <AppLogo className="size-9" />
        <div>
          <h2 className="m-0 text-lg font-extrabold text-agnes-strong">Agnes Video Studio</h2>
          <p className="mt-1 text-xs text-agnes-muted">AI Video Creation</p>
        </div>
      </div>

      <nav className="grid content-start gap-7 overflow-y-auto" aria-label="主导航">
        <RailGroup
          title="创作"
          items={["Text to Video", "Image to Video", "我的素材"]}
          active={activeItem}
          onItemSelect={(item) => {
            if (item === "Text to Video") {
              onViewChange("studio");
            }
          }}
        />
        <RailGroup
          title="任务"
          items={["任务队列", "历史记录"]}
          active={activeItem}
          badges={{ 任务队列: "2", 历史记录: String(historyCount) }}
          onItemSelect={(item) => {
            if (item === "历史记录") {
              onViewChange("history");
            }
          }}
        />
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

/** Opens a collapsed side panel from smaller windows without duplicating page routes. */
function ResponsivePanelDialog({
  label,
  title,
  side,
  children,
}: {
  label: string;
  title: string;
  side: "left" | "right";
  children: ReactNode;
}) {
  const positionClass = side === "left" ? "left-3 sm:left-4" : "right-3 sm:right-4";

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button type="button" className="control-button xl:hidden">
          {label}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/65" />
        <Dialog.Content
          className={`panel-surface fixed bottom-3 top-3 z-50 grid w-[min(388px,calc(100vw-24px))] grid-rows-[auto_minmax(0,1fr)] overflow-hidden p-4 sm:bottom-4 sm:top-4 sm:w-[min(420px,calc(100vw-32px))] ${positionClass}`}
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <Dialog.Title className="m-0 text-lg font-bold text-agnes-strong">{title}</Dialog.Title>
            <Dialog.Close className="control-button min-h-8 px-3 text-xs">关闭</Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Renders the shared Agnes product icon used in the desktop UI chrome. */
function AppLogo({ className }: { className: string }) {
  return <img src={agnesIconUrl} alt="" aria-hidden="true" className={`${className} shrink-0 rounded-agnes object-contain`} />;
}

/** Renders one navigation group in the left rail. */
function RailGroup({
  title,
  items,
  active,
  badges,
  onItemSelect,
}: {
  title: string;
  items: string[];
  active?: string;
  badges?: Record<string, string>;
  onItemSelect?: (item: string) => void;
}) {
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
            onClick={() => onItemSelect?.(item)}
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
            <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl border border-dashed border-slate-400/30 text-xl text-slate-300 sm:mb-5 sm:size-20 sm:text-2xl">▶</div>
            <h2 className="m-0 text-2xl font-extrabold text-agnes-strong sm:text-3xl">{isGenerating ? "正在生成视频" : "等待第一条视频"}</h2>
            <p className="mt-3 text-sm leading-7 text-agnes-muted">
              {isGenerating ? "任务已提交，生成完成后会自动出现在这里。" : "在下方输入创意描述，选择参数，然后点击“生成视频”。"}
            </p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-[auto_auto_minmax(42px,1fr)_auto_auto] items-center gap-2 border-t border-agnes-line bg-black/40 px-3 text-xs text-slate-300 sm:gap-4 sm:px-5 sm:text-sm">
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
    <section className="workspace-surface relative z-10 grid gap-4 p-4">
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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(5,minmax(110px,1fr))_44px]">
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

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-3">
          <button type="button" className="control-button">
            随机灵感
          </button>
          <button type="button" className="control-button">
            推荐提示词
          </button>
        </div>
        <button
          type="button"
          className="min-h-14 w-full rounded-agnes bg-gradient-to-br from-agnes-cyan via-agnes-blue to-agnes-violet px-7 text-base font-extrabold text-white shadow-lg shadow-blue-950/40 disabled:cursor-not-allowed disabled:opacity-55 sm:w-auto sm:min-w-56"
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
  className?: string;
  config: ProviderConfig;
  status: { text: string; tone: StatusTone };
  recentRuns: VideoRunRecord[];
  isRefreshing: boolean;
  saveStatus: SaveConfigStatus;
  saveError: string;
  currentAspectRatio: string;
  frameCount: number;
  onConfigChange: (field: keyof ProviderConfig, value: string) => void;
  onSaveConfig: () => void;
  onRefreshHistory: () => void;
  onRunSelect: (record: VideoRunRecord) => void;
}

/** Renders creator settings, task status, recent history, and provider dialog. */
function Inspector({
  className = "",
  config,
  status,
  recentRuns,
  isRefreshing,
  saveStatus,
  saveError,
  currentAspectRatio,
  frameCount,
  onConfigChange,
  onSaveConfig,
  onRefreshHistory,
  onRunSelect,
}: InspectorProps) {
  const studio = useStore(studioStore);

  return (
    <aside className={`col-start-3 grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] gap-4 border-l border-agnes-line bg-agnes-rail/90 p-4 pt-7 ${className}`}>
      <div className="flex min-h-10 items-center justify-between">
        <h2 className="m-0 text-lg font-bold text-agnes-strong">渲染设置</h2>
        <SettingsDialog config={config} saveStatus={saveStatus} saveError={saveError} onConfigChange={onConfigChange} onSaveConfig={onSaveConfig} />
      </div>

      <section className="workspace-surface grid gap-4 p-4">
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

      <TaskActivityPanel
        status={status}
        recentRuns={recentRuns}
        isRefreshing={isRefreshing}
        frameCount={frameCount}
        onRefreshHistory={onRefreshHistory}
        onRunSelect={onRunSelect}
      />
    </aside>
  );
}

/** Consolidates task health, quota, and recent persisted runs into one inspector surface. */
function TaskActivityPanel({
  status,
  recentRuns,
  isRefreshing,
  frameCount,
  onRefreshHistory,
  onRunSelect,
}: {
  status: { text: string; tone: StatusTone };
  recentRuns: VideoRunRecord[];
  isRefreshing: boolean;
  frameCount: number;
  onRefreshHistory: () => void;
  onRunSelect: (record: VideoRunRecord) => void;
}) {
  const statusColor = status.tone === "error" ? "text-red-300" : status.tone === "ok" ? "text-emerald-300" : "text-amber-300";

  return (
    <section className="workspace-surface grid min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] gap-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="m-0 text-lg font-bold text-agnes-strong">任务状态</h3>
        <button type="button" className="control-button min-h-8 px-3 text-xs" onClick={onRefreshHistory}>
          {isRefreshing ? "刷新中" : "刷新"}
        </button>
      </div>

      <div className="grid gap-2 rounded-agnes border border-agnes-line bg-black/20 p-3">
        <div className="grid grid-cols-2 gap-2">
          <span className="grid gap-1 rounded-md bg-black/20 p-2">
            <span className="text-xs text-agnes-muted">服务器</span>
            <strong className="text-sm text-agnes-strong">正常</strong>
          </span>
          <span className="grid gap-1 rounded-md bg-black/20 p-2">
            <span className="text-xs text-agnes-muted">今日生成</span>
            <strong className="text-sm text-agnes-strong">12 / 200</strong>
          </span>
          <span className="grid gap-1 rounded-md bg-black/20 p-2">
            <span className="text-xs text-agnes-muted">积分余额</span>
            <strong className="text-sm text-agnes-strong">1,240</strong>
          </span>
          <span className="grid gap-1 rounded-md bg-black/20 p-2">
            <span className="text-xs text-agnes-muted">帧数</span>
            <strong className="text-sm text-agnes-strong">{frameCount}</strong>
          </span>
        </div>
        <p className={`border-t border-agnes-line pt-3 text-xs leading-6 ${statusColor}`}>{status.text}</p>
      </div>

      <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-2">
        <div className="flex items-center justify-between gap-3">
          <strong className="text-sm text-agnes-strong">最近记录</strong>
          {recentRuns.length === 0 ? <span className="text-xs text-agnes-muted">暂无历史</span> : null}
        </div>
        {recentRuns.length > 0 ? (
          <ol className="grid content-start gap-3 overflow-y-auto text-xs">
            <AnimatePresence initial={false}>
              {recentRuns.map((entry) => (
                <motion.li
                  className="grid gap-2"
                  key={entry.run_uid}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                >
                  <RunRecordButton record={entry} compact onSelect={onRunSelect} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        ) : null}
      </div>
    </section>
  );
}

/** Renders the full persisted history view in the main workspace area. */
function HistoryView({
  records,
  filter,
  isLoading,
  onFilterChange,
  onRefresh,
  onRunSelect,
}: {
  records: VideoRunRecord[];
  filter: HistoryFilter;
  isLoading: boolean;
  onFilterChange: (filter: HistoryFilter) => void;
  onRefresh: () => void;
  onRunSelect: (record: VideoRunRecord) => void;
}) {
  const filteredRecords = records.filter((record) => filter === "all" || record.status === filter);
  const filters: Array<{ value: HistoryFilter; label: string }> = [
    { value: "all", label: "全部" },
    { value: "completed", label: "完成" },
    { value: "failed", label: "失败" },
    { value: "running", label: "运行中" },
  ];

  return (
    <section className="workspace-surface grid min-h-[520px] grid-rows-[auto_minmax(0,1fr)] gap-4 p-4 xl:min-h-0" aria-label="历史记录列表">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-2">
          {filters.map((item) => (
            <button type="button" className="segmented-button" data-active={filter === item.value} key={item.value} onClick={() => onFilterChange(item.value)}>
              {item.label}
            </button>
          ))}
        </div>
        <button type="button" className="control-button" onClick={onRefresh}>
          刷新
        </button>
      </div>

      <div className="min-h-0 overflow-y-auto">
        {isLoading ? <p className="m-0 text-sm text-agnes-muted">加载中</p> : null}
        {!isLoading && filteredRecords.length === 0 ? <p className="m-0 text-sm text-agnes-muted">暂无匹配记录</p> : null}
        {filteredRecords.length > 0 ? (
          <ol className="grid gap-3">
            {filteredRecords.map((record) => (
              <li key={record.run_uid}>
                <RunRecordButton record={record} onSelect={onRunSelect} />
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </section>
  );
}

/** Renders a selectable persisted run record for history and recent lists. */
function RunRecordButton({
  record,
  compact = false,
  onSelect,
}: {
  record: VideoRunRecord;
  compact?: boolean;
  onSelect: (record: VideoRunRecord) => void;
}) {
  return (
    <button
      type="button"
      className={`grid w-full gap-2 rounded-agnes border border-agnes-line bg-black/20 text-left transition hover:border-agnes-cyan/60 hover:bg-agnes-soft/55 ${
        compact ? "p-3" : "p-4"
      }`}
      onClick={() => onSelect(record)}
    >
      <span className="flex items-center justify-between gap-3">
        <span className={`rounded-full border px-2 py-0.5 text-xs ${statusBadgeClass(record.status)}`}>{statusLabel(record.status)}</span>
        <time className="text-xs text-agnes-muted">{formatRunTime(record.updated_at)}</time>
      </span>
      <strong className={`${compact ? "line-clamp-2 text-xs" : "line-clamp-2 text-sm"} font-semibold text-agnes-strong`}>{promptSummary(record.prompt)}</strong>
      <span className="text-xs leading-5 text-agnes-muted">{parameterSummary(record)}</span>
      {record.status === "completed" ? <span className="text-xs text-emerald-300">{record.video_url ? "结果可预览" : "无结果链接"}</span> : null}
      {record.status === "failed" ? <span className="line-clamp-2 text-xs text-red-300">{record.error_message || "任务失败"}</span> : null}
    </button>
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
  saveStatus,
  saveError,
  onConfigChange,
  onSaveConfig,
}: {
  config: ProviderConfig;
  saveStatus: SaveConfigStatus;
  saveError: string;
  onConfigChange: (field: keyof ProviderConfig, value: string) => void;
  onSaveConfig: () => void;
}) {
  const studio = useStore(studioStore);
  const providerPreset = providerPresetId(config);
  const saveFeedback = saveConfigFeedback(saveStatus, saveError);

  /** Applies a provider preset without changing credentials or custom endpoints. */
  function handleProviderChange(value: ProviderPresetId) {
    if (value === "custom-compatible") {
      return;
    }

    const preset = PROVIDER_PRESETS.find((item) => item.id === value);
    if (!preset) {
      return;
    }

    onConfigChange("base_url", preset.base_url);
    onConfigChange("model", preset.model);
  }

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
          <ProviderSelect value={providerPreset} onChange={handleProviderChange} />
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
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className={`m-0 min-h-6 text-sm ${saveFeedback.className}`} aria-live="polite">
              {saveFeedback.text}
            </p>
            <button
              type="button"
              className="min-h-12 min-w-40 rounded-agnes bg-gradient-to-br from-agnes-cyan via-agnes-blue to-agnes-violet font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-55"
              disabled={saveStatus === "saving"}
              onClick={onSaveConfig}
            >
              {saveFeedback.buttonLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Renders the provider preset selector while keeping Base URL as the persisted source of truth. */
function ProviderSelect({ value, onChange }: { value: ProviderPresetId; onChange: (value: ProviderPresetId) => void }) {
  return (
    <label className="grid gap-2 text-sm text-agnes-muted">
      供应商
      <Select.Root value={value} onValueChange={(nextValue) => onChange(nextValue as ProviderPresetId)}>
        <Select.Trigger className="flex min-h-10 items-center justify-between rounded-md border border-agnes-line bg-black/25 px-3 text-left text-agnes-ink">
          <Select.Value />
          <Select.Icon>⌄</Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="z-50 rounded-agnes border border-agnes-line bg-agnes-raised p-1 text-agnes-ink shadow-agnes">
            <Select.Viewport>
              {PROVIDER_PRESETS.map((provider) => (
                <Select.Item className="cursor-pointer rounded-md px-3 py-2 text-sm outline-none hover:bg-agnes-soft" value={provider.id} key={provider.id}>
                  <Select.ItemText>{provider.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </label>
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

/** Trims provider fields into the Rust struct shape expected by IPC. */
function gatherConfig(config: ProviderConfig): ProviderConfig {
  return {
    api_key: config.api_key.trim(),
    base_url: config.base_url.trim(),
    model: config.model.trim(),
  };
}

/** Derives the selected provider from persisted endpoint fields without storing duplicate state. */
function providerPresetId(config: ProviderConfig): ProviderPresetId {
  const matchedPreset = PROVIDER_PRESETS.find((provider) => provider.base_url === config.base_url && provider.model === config.model);
  return matchedPreset?.id ?? "custom-compatible";
}

/** Maps config-save lifecycle into visible dialog copy. */
function saveConfigFeedback(status: SaveConfigStatus, error: string): { buttonLabel: string; className: string; text: string } {
  if (status === "saving") {
    return { buttonLabel: "保存中", className: "text-agnes-muted", text: "正在保存配置..." };
  }
  if (status === "saved") {
    return { buttonLabel: "已保存", className: "text-emerald-300", text: "配置已保存" };
  }
  if (status === "error") {
    return { buttonLabel: "重新保存", className: "text-red-300", text: error || "保存失败，请检查配置后重试" };
  }

  return { buttonLabel: "保存配置", className: "text-agnes-muted", text: "" };
}

/** Converts form-like values into integers without leaking NaN through IPC. */
function safeInteger(value: number | string): number {
  return Number.parseInt(String(value), 10) || 0;
}

/** Maps persisted status codes to compact Chinese labels. */
function statusLabel(status: string): string {
  if (status === "completed") {
    return "完成";
  }
  if (status === "failed") {
    return "失败";
  }
  if (status === "running") {
    return "运行中";
  }
  if (status === "queued") {
    return "排队中";
  }
  if (status === "cancelled") {
    return "已取消";
  }
  return status || "未知";
}

/** Returns a status badge class without exposing storage values as UI styling. */
function statusBadgeClass(status: string): string {
  if (status === "completed") {
    return "border-emerald-400/45 bg-emerald-400/10 text-emerald-200";
  }
  if (status === "failed") {
    return "border-red-400/45 bg-red-400/10 text-red-200";
  }
  if (status === "running") {
    return "border-amber-300/45 bg-amber-300/10 text-amber-100";
  }
  return "border-agnes-line bg-agnes-soft/40 text-agnes-muted";
}

/** Formats persisted SQLite timestamps while tolerating older raw values. */
function formatRunTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toLocaleString([], {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return value;
}

/** Keeps long prompts scannable in compact history cards. */
function promptSummary(prompt: string): string {
  const summary = prompt.trim();
  return summary || "无提示词";
}

/** Summarizes generation settings copied from the persisted run record. */
function parameterSummary(record: VideoRunRecord): string {
  return `${record.width}x${record.height} · ${record.num_frames} 帧 · ${record.frame_rate} FPS · ${record.model}`;
}

/** Normalizes command errors into a visible status string for the renderer. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "请求失败");
}

/** Detects local browser previews where Tauri's invoke bridge is unavailable. */
function isTauriPreviewUnavailable(error: unknown): boolean {
  return errorMessage(error).includes("reading 'invoke'");
}
