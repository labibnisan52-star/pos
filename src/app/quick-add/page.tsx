"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MessageSquarePlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTranslation } from "@/lib/i18n";
import { useQuickAdd } from "@/components/quick-add/useQuickAdd";
import CategoryBar from "@/components/quick-add/CategoryBar";
import MessageList from "@/components/quick-add/MessageList";
import InputBar from "@/components/quick-add/InputBar";

const LOCALE = "en" as const;

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-lg bg-[#f1eee8] px-2.5 py-1 text-[11px] font-semibold text-gray-800">
      {children}
    </span>
  );
}

export default function QuickAddPage() {
  const router = useRouter();
  const { t } = useTranslation(LOCALE);
  const { user, loading } = useAuth();
  const [text, setText] = useState("");
  const {
    messages,
    categories,
    selectedCategory,
    selectCategory,
    addCategory,
    enqueueImages,
    send,
    retry,
    undo,
    edit,
  } = useQuickAdd();

  useEffect(() => {
    if (!loading && !user) router.replace("/");
  }, [loading, user, router]);

  if (loading || !user) return <div className="flex-1 bg-[#f6f4f0]" />;

  const example = t("qa.example");

  return (
    <main className="flex flex-1 min-h-0 flex-col bg-[#f6f4f0]">
      <MessageList
        messages={messages}
        categories={categories}
        onRetry={retry}
        onUndo={undo}
        onEdit={edit}
      >
        <div className="mb-1">
          <h1 className="font-display text-xl font-bold text-gray-900 md:text-[26px]">{t("qa.title")}</h1>
          <p className="mt-0.5 hidden text-xs text-gray-500 md:block">{t("qa.subtitle")}</p>
        </div>

        {messages.length === 0 && (
          <div className="rounded-2xl border border-[#ebe7e0] bg-white px-5 py-6 text-center">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-[#fbeae2] text-[#c4552c]">
              <MessageSquarePlus className="h-5 w-5" />
            </div>
            <h2 className="font-display text-[15px] font-bold text-gray-900">
              <span className="hidden md:inline">{t("qa.heroTitle")}</span>
              <span className="md:hidden">{t("qa.heroTitleShort")}</span>
            </h2>

            {/* Desktop: body then chips */}
            <p className="mt-1 hidden text-xs text-gray-600 md:block">{t("qa.heroBody")}</p>
            <div className="mt-3 hidden items-center justify-center gap-1.5 md:flex">
              <Chip>{t("qa.partName")}</Chip>,<Chip>{t("qa.partCost")}</Chip>,<Chip>{t("qa.partSell")}</Chip>,
              <Chip>{t("qa.partStock")}</Chip>
            </div>

            {/* Mobile: chips then body */}
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 md:hidden">
              <Chip>{t("qa.partName")}</Chip>
              <Chip>{t("qa.partCostShort")}</Chip>
              <Chip>{t("qa.partSellShort")}</Chip>
              <Chip>{t("qa.partStock")}</Chip>
            </div>
            <p className="mt-2 text-xs text-gray-600 md:hidden">{t("qa.heroBodyShort")}</p>

            <button
              type="button"
              onClick={() => setText(example)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#e2ddd4] px-3 py-2 text-[11px] text-gray-600 hover:border-[#c4552c] hover:bg-[#fbeae2]/40"
            >
              <span>
                <span className="hidden md:inline">{t("qa.tryExample")}</span>
                <span className="md:hidden">{t("qa.tryShort")}</span>
              </span>
              <span className="font-mono font-bold text-gray-900">{example}</span>
            </button>
          </div>
        )}
      </MessageList>

      <InputBar
        text={text}
        onTextChange={setText}
        onPickImages={enqueueImages}
        onSend={send}
        category={
          <CategoryBar
            categories={categories}
            selectedCategory={selectedCategory}
            onSelectCategory={selectCategory}
            onAddCategory={addCategory}
          />
        }
      />
    </main>
  );
}
