import { OPEN_BAY_IVORY, OPEN_BAY_PATH, OPEN_BAY_SIZE, OPEN_BAY_TERRACOTTA } from "@/domain/depotflow-brand";

export function DepotFlowMark({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-depotflow-mark="open-bay"
      viewBox={`0 0 ${OPEN_BAY_SIZE} ${OPEN_BAY_SIZE}`}
      className={`size-10 shrink-0 rounded-xl ${className}`}
    >
      <path fill={OPEN_BAY_TERRACOTTA} d="M0 0h64v64H0z" />
      <path fill={OPEN_BAY_IVORY} d={OPEN_BAY_PATH} />
    </svg>
  );
}
