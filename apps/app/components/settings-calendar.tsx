"use client";

// Settings → Calendar: a private .ics address with the meetings on your deals, for Google,
// Outlook or Apple Calendar to subscribe to (decision 91). The address is shown once, right
// after it is made (only its hash is kept); a new one retires the old; turning it off retires it.

import { useState } from "react";
import {
  Attention,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  type ConfirmRequest,
} from "@baseworks/ui";
import { useApp, useQuery } from "@/lib/app-state";
import { AdapterError } from "@/lib/data";
import { relativeTime } from "@/lib/i18n";
import { CopyBlock, errorText } from "./copy-block";

export function CalendarFeed() {
  const { t, adapter, notify, locale } = useApp();
  const [version, setVersion] = useState(0);
  const feed = useQuery(() => adapter.calendarFeed(), [adapter, version]);
  const reload = () => setVersion((v) => v + 1);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const make = async () => {
    setBusy(true);
    try {
      setUrl((await adapter.createCalendarFeed()).url);
      reload();
    } catch (e) {
      notify(t("app.error", { message: errorText(e) }));
    } finally {
      setBusy(false);
    }
  };
  const renew = () =>
    setConfirm({
      title: t("cal.renew.title"),
      intro: t("cal.renew.intro"),
      losses: [t("cal.renew.loss")],
      confirmLabel: t("cal.renew.action"),
      onConfirm: make,
    });
  const off = () =>
    setConfirm({
      title: t("cal.off.title"),
      intro: t("cal.off.intro"),
      losses: [t("cal.renew.loss")],
      confirmLabel: t("cal.off.action"),
      onConfirm: async () => {
        try {
          await adapter.removeCalendarFeed();
          setUrl(null);
          reload();
          notify(t("cal.off.done"));
        } catch (e) {
          notify(t("app.error", { message: errorText(e) }));
        }
      },
    });

  const active = feed.data?.active ?? false;
  return (
    <Card id="calendar" title={t("cal.title")} hint={t("cal.hint")}>
      <CardBody>
        {feed.error instanceof AdapterError && feed.error.code === "forbidden" ? (
          <Attention tone="warn">{t("cal.personOnly")}</Attention>
        ) : url ? (
          <>
            <CopyBlock label={t("cal.url")} text={url} strong />
            <p className="qp-cal-note">{t("cal.howto")}</p>
            <Attention tone="warn">{t("cal.private")}</Attention>
          </>
        ) : active ? (
          <p className="qp-cal-note">
            {t("cal.on", {
              when: feed.data?.createdAt ? relativeTime(locale, feed.data.createdAt) : "",
            })}
          </p>
        ) : (
          <p className="qp-cal-note">{t("cal.offText")}</p>
        )}
        <div className="qp-cal-actions">
          {active || url ? (
            <>
              <Button small onClick={renew} disabled={busy}>
                {t("cal.renew.button")}
              </Button>
              <Button small tone="ghost" onClick={off} disabled={busy}>
                {t("cal.off.button")}
              </Button>
            </>
          ) : (
            <Button small onClick={() => void make()} disabled={busy || feed.loading}>
              {t("cal.make")}
            </Button>
          )}
        </div>
      </CardBody>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
  );
}
