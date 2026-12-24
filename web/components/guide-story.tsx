"use client";

import clsx from "clsx";
import { Pause, Play, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Attempt, RunPlan } from "@/lib/run";
import { attemptName, type Change } from "@/lib/story";
import { AttemptTabs } from "./attempt-tabs";
import { ChangeStrip } from "./change-strip";
import { Matrix } from "./matrix";
import { Button } from "./ui";

export interface Chapter {
  /** The plan with the steps of this attempt */
  plan: RunPlan;
  /** Without its logs, which the homepage does not need */
  attempt: Attempt;
  working: number;
  change: Change | null;
  /** The log lines that prove the result */
  proofs: { title: string; text: string; href: string; works: boolean }[];
}

const EACH_MS = 2600;

/** The recorded run in three clicks. It plays once when it comes into view, until someone takes over. */
export function GuideStory({ chapters, commands }: { chapters: Chapter[]; commands: string[] }) {
  const last = chapters.length - 1;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setIndex(last);
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setPlaying(true);
        seen.disconnect();
      },
      { threshold: 0.35 },
    );
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [last]);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      setIndex(index + 1);
      if (index + 1 >= last) setPlaying(false);
    }, EACH_MS);
    return () => clearTimeout(timer);
  }, [playing, index, last]);

  const chapter = chapters[index];
  return (
    <div ref={box} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <AttemptTabs
          working={chapters.map((c) => c.working)}
          machines={chapter.plan.machines.length}
          selected={index}
          filling={playing ? EACH_MS : undefined}
          onSelect={(i) => {
            setPlaying(false);
            setIndex(i);
          }}
        />
        <Button
          variant="quiet"
          onClick={() => {
            if (!playing && index === last) setIndex(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause aria-hidden /> : index === last ? <RotateCcw aria-hidden /> : <Play aria-hidden />}
          {playing ? "Pause" : index === last ? "Play again" : "Play"}
        </Button>
      </div>
      <Matrix plan={chapter.plan} attempt={chapter.attempt} caption={`${attemptName(index)}: status of each step on each machine`} />
      {/* All chapters share one place, so the page does not move when the text changes. */}
      <div className="grid grid-cols-[minmax(0,1fr)] *:col-start-1 *:row-start-1">
        {chapters.map((c, i) => (
          <div key={i === index ? `${i} open` : i} className={clsx("grid content-start gap-4", i !== index && "invisible")}>
            {c.change && <ChangeStrip name={attemptName(i)} change={c.change} commands={commands} />}
            <ul className={clsx("grid gap-x-8 gap-y-4", c.proofs.length > 1 && "lg:grid-cols-2")}>
              {c.proofs.map((proof) => (
                <li key={proof.title} className="appear min-w-0">
                  <h3 className="font-semibold">{proof.title}</h3>
                  <p
                    translate="no"
                    className={clsx("mt-2 rounded-control px-3 py-2 font-mono text-code wrap-anywhere", proof.works ? "bg-pass/12 text-pass" : "bg-fail/12 text-fail")}
                  >
                    {proof.text}
                  </p>
                  <Link href={proof.href} className="mt-1 inline-block py-1.5 text-info underline-offset-4 hover:underline pointer-coarse:py-3">
                    See it in the log<span className="sr-only">: {proof.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
