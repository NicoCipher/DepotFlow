type ConnectionHint = { saveData?: boolean; effectiveType?: string; downlink?: number };

export function mayWarmSalesCode({ allowed, visible, mobile, connection }: {
  allowed: boolean;
  visible: boolean;
  mobile: boolean;
  connection?: ConnectionHint;
}) {
  return allowed && visible && mobile && !!connection &&
    connection.saveData === false && connection.effectiveType === "4g" &&
    typeof connection.downlink === "number" && connection.downlink >= 3;
}
