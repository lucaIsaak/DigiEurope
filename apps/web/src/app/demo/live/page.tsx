"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

/**
 * Live demo entry: prepares Tim Hoffmann's application (filled in, every document attached) and opens it, ready to submit.
 * Opening this page again starts the demo over from the same point.
 */
export default function LiveDemo() {
  const { lang, t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api.demoLiveCase(lang).then((c) => router.replace(`/case/${c.id}`)).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [lang, router]);
  return error ? <p className="banner banner-bad" role="alert">{error}</p> : <Spinner label={t("common.loading")} />;
}
