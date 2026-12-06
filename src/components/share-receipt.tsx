"use client";

import { useEffect, useState } from "react";

type ReceiptShareItem = {
  name: string;
  quantity: string;
  amount: string;
};

type ReceiptImageData = {
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  title: string;
  customer: string;
  date: string;
  method: string;
  tenders?: { method: string; amount: string }[];
  amount: string;
  total?: string;
  balanceLabel: string;
  balance: string;
  deposit?: { amount: string; method: string; totalReceived: string; empties?: string[] };
  account?: {
    bd: string;
    saleTotal: string;
    collected: string;
    cd: string;
  };
  status: "paid" | "partial" | "unpaid" | "voided";
  note?: string;
  items: ReceiptShareItem[];
};

const receiptWidth = 1080;
const sidePadding = 76;
const contentWidth = receiptWidth - sidePadding * 2;

function wrapLines(
  context: CanvasRenderingContext2D,
  value: string,
  maxWidth: number,
) {
  const paragraphs = value.split(/\r?\n/);
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }

    let line = words[0];
    for (const word of words.slice(1)) {
      const candidate = line + " " + word;
      if (context.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }

  return lines;
}

function fitLabel(context:CanvasRenderingContext2D, value:string, width:number, forceEllipsis=false) {
  if(!forceEllipsis && context.measureText(value).width<=width) return value;
  const chars=Array.from(value);
  let lo=0,hi=chars.length;
  while(lo<hi){
    const mid=Math.ceil((lo+hi)/2);
    if(context.measureText(chars.slice(0,mid).join("")+"…").width<=width) lo=mid;
    else hi=mid-1;
  }
  return chars.slice(0,lo).join("").trimEnd()+"…";
}

function drawCenteredText(
  context: CanvasRenderingContext2D,
  value: string,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const lines = wrapLines(context, value, maxWidth);
  context.textAlign = "center";
  for (const line of lines) {
    context.fillText(line, receiptWidth / 2, y);
    y += lineHeight;
  }
  return y;
}

function drawDivider(context: CanvasRenderingContext2D, y: number) {
  context.strokeStyle = "#d6d3d1";
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(sidePadding, y);
  context.lineTo(receiptWidth - sidePadding, y);
  context.stroke();
}

function drawSummaryRow(
  context: CanvasRenderingContext2D,
  label: string,
  value: string,
  y: number,
  emphasized = false,
) {
  context.textAlign = "left";
  context.fillStyle = emphasized ? "#052e16" : "#44403c";
  context.font = (emphasized ? "700 34px " : "500 29px ") + "Arial, sans-serif";
  context.fillText(label, sidePadding, y);

  context.textAlign = "right";
  context.fillStyle = emphasized ? "#052e16" : "#1c1917";
  context.font = (emphasized ? "700 38px " : "700 30px ") + "Arial, sans-serif";
  context.fillText(value, receiptWidth - sidePadding, y);
  return y + (emphasized ? 62 : 52);
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the receipt QR code."));
    image.src = src;
  });
}

function canvasToPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create the receipt image."));
    }, "image/png");
  });
}

const longReceiptMessage = "This order is too long for one image. Open the full receipt to see every drink.";
class ReceiptTooLongError extends Error {}

function wrapReceiptLabel(c: CanvasRenderingContext2D, value: string, width: number) {
  // Wrap even unusually long unbroken names; never replace any part with an ellipsis.
  return wrapLines(c, value, width).flatMap((line) => {
    if (c.measureText(line).width <= width) return [line];
    const parts: string[] = [];
    let current = "";
    for (const character of line) {
      if (current && c.measureText(current + character).width > width) {
        parts.push(current);
        current = "";
      }
      current += character;
    }
    if (current) parts.push(current);
    return parts;
  });
}

async function createShareCard(number: string, qrDataUrl: string, data: ReceiptImageData) {
  const width = 1080, edge = 44, right = width - edge;
  const ink = "#122a21", muted = "#52675e", rule = "#dee6df";
  const moss = "#103a2a", sage = "#c5dfce", paper = "#f2f5ed";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Receipt image generation is unavailable.");
  const c = context;

  function box(x: number, y: number, w: number, h: number, radius: number, colour: string) {
    c.fillStyle = colour;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    c.fill();
  }
  function text(value: string, x: number, y: number, options: {
    size?: number; weight?: number; color?: string;
    align?: CanvasTextAlign; max?: number; shorten?: boolean;
  } = {}) {
    const { size = 31, weight = 600, color = ink, align = "left", max, shorten = false } = options;
    c.textAlign = align;
    c.textBaseline = "alphabetic";
    c.font = `${weight} ${size}px Arial, sans-serif`;
    c.fillStyle = color;
    if (max == null) c.fillText(value, x, y);
    else if (shorten) c.fillText(fitLabel(c, value, max), x, y);
    else c.fillText(value, x, y, max);
  }
  function line(x: number, leftEnd: number, y: number, color = rule, dashed = false) {
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.setLineDash(dashed ? [9, 8] : []);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(leftEnd, y);
    c.stroke();
    c.setLineDash([]);
  }
  const pad = edge + 39, end = right - 39;
  const center = pad + 541, nameWidth = 390, quantityWidth = 254, amountWidth = end - center - quantityWidth / 2 - 16;
  const rows = data.items.map(item => {
    c.font = "700 33px Arial, sans-serif";
    const names = wrapReceiptLabel(c, item.name, nameWidth);
    c.font = "600 29px Arial, sans-serif";
    const quantities = wrapReceiptLabel(c, item.quantity, quantityWidth);
    return { item, names, quantities, height: 55 + (Math.max(names.length, quantities.length, 1) - 1) * 33 };
  });
  const rowsHeight = rows.reduce((sum, item) => sum + item.height, 0);
  // Keep the surface within conservative mobile canvas dimensions.
  // The verified link, not a partial PNG, is the fallback for a very long order.
  const heightBudget = 1500 + rowsHeight;
  if (heightBudget > 4000) throw new ReceiptTooLongError(longReceiptMessage);
  canvas.height = heightBudget;

  const voided = data.status === "voided";
  const deposit = data.deposit;
  const account = data.account;
  box(0, 0, width, canvas.height, 0, paper);
  box(edge, 36, 49, 49, 15, moss);
  text("D", edge + 24.5, 71, { color: sage, size: 32, weight: 800, align: "center" });
  text("DepotFlow", edge + 64, 71, { size: 33, weight: 800 });
  text(data.date, right, 71, { color: muted, align: "right", size: 28, max: 300 });

  const hero = 110;
  box(edge, hero, right - edge, 287, 36, moss);
  // A cropped ripple marks the brand without competing with the figures.
  c.save();
  c.beginPath();
  c.roundRect(edge, hero, right - edge, 287, 36);
  c.clip();
  c.strokeStyle = "#32604b";
  c.lineWidth = 2.5;
  for (let i = 0; i < 5; i++) {
    c.beginPath();
    c.arc(right - 12, hero + 284, 55 + i * 37, Math.PI, Math.PI * 1.5);
    c.stroke();
  }
  c.restore();

  const badge = voided ? "VOIDED" : "SALE RECEIPT";
  box(end - 208, hero + 32, 208, 44, 22, voided ? "#ffdbd0" : "#244f3e");
  text(badge, end - 104, hero + 61, { color: voided ? "#751d16" : "#d0e6d7", size: 22, weight: 800, align: "center" });
  text(data.businessName, pad, hero + 65, { size: 37, weight: 800, color: "#fff", max: end - pad - 233, shorten: true });
  text(voided ? (deposit ? "Originally received" : "Original balance (C/D)") : deposit ? "Total received" : "Balance after this sale (C/D)", pad, hero + 128, { color: sage, size: 30, weight: 650 });
  text(deposit?.totalReceived ?? account?.cd ?? "", pad, hero + 219, { size: 89, weight: 800, color: "#fff", max: end - pad - 120 });
  text(voided ? "Not a valid payment" : number, pad, hero + 261, { size: 25, color: "#bdd1c5", max: end - pad - 180, shorten: true });
  if (voided) text(number, end, hero + 261, { size: 25, color: "#bdd1c5", align: "right", max: 325, shorten: true });

  let y = hero + 305;
  function row(label: string, value: string, baseline: number, emphasis = false) {
    text(label, pad, baseline, { color: emphasis ? ink : muted, size: 30, weight: emphasis ? 750 : 550, max: 565 });
    text(value, end, baseline, { align: "right", size: 34, weight: 800, max: 305 });
  }

  if (deposit) {
    // A separate return stub keeps a refundable deposit out of the drinks balance.
    box(edge, y, right - edge, 104, 25, "#fff");
    const mid = width / 2;
    c.fillStyle = rule;
    c.fillRect(mid, y + 21, 2, 62);
    text("Paid for drinks", pad, y + 36, { color: muted, size: 28 });
    text(data.amount, pad, y + 79, { size: 36, weight: 800, max: mid - pad - 20 });
    text(voided ? "Original drinks balance" : "Still owed for drinks", mid + 29, y + 36, { color: muted, size: 28, max: end - mid - 29 });
    text(data.balance, mid + 29, y + 79, { size: 36, weight: 800, max: end - mid - 29 });
    y += 118;
    box(edge, y, right - edge, 120, 27, "#e2eddd");
    line(pad, end, y + 16, "#96ad9d", true);
    row(voided ? "Original deposit" : "Refundable deposit", deposit.amount, y + 60, true);
    const empties = !voided && deposit.empties?.length === 1 ? deposit.empties[0] : null;
    text(empties ?? (voided ? "Original payment only" : "Empties covered on the full receipt"), pad, y + 97, { color: "#39574a", size: 25, max: end - pad, shorten: true });
    y += 139;
  } else if (account) {
    box(edge, y, right - edge, 161, 25, "#fff");
    row("Previous balance (B/D)", account.bd, y + 43);
    row("This sale", account.saleTotal, y + 88);
    row("Payment received", data.status === "unpaid" ? account.collected : "−" + account.collected, y + 133);
    y += 180;
  }

  if (rows.length) {
    const cardY = y;
    let baseline = cardY + 137;
    const sectionHeight = 127 + rowsHeight;
    box(edge, cardY, right - edge, sectionHeight, 26, "#fff");
    text("Drinks", pad, cardY + 47, { size: 37, weight: 800 });
    if (deposit && data.total) text(data.total, end, cardY + 47, { align: "right", size: 34, weight: 800, max: 296 });
    text("Drink", pad, cardY + 89, { color: muted, size: 25 });
    text("Quantity", center, cardY + 89, { color: muted, size: 25, align: "center" });
    text("Amount", end, cardY + 89, { color: muted, size: 25, align: "right" });
    line(pad, end, cardY + 102);
    for (const [index, { item, names, quantities, height }] of rows.entries()) {
      names.forEach((name, i) => text(name, pad, baseline + i * 33, { size: 33, weight: 700, max: nameWidth }));
      quantities.forEach((qty, i) => text(qty, center, baseline + i * 33, { size: 29, color: muted, align: "center", max: quantityWidth }));
      text(item.amount, end, baseline, { size: 33, weight: 800, align: "right", max: amountWidth });
      if (index < rows.length - 1) line(pad, end, baseline + height - 41);
      baseline += height;
    }
    y += sectionHeight + 16;
  }

  const tenders = data.tenders ?? [];
  const drinkPaid = data.amount !== "₦0";
  const paymentRows = tenders.length
    ? tenders.map(t => [t.method, t.amount])
    : data.status !== "unpaid" && (!deposit || drinkPaid) ? [[deposit ? "Drinks paid by" : "Paid by", data.method]] : [];
  if (deposit) paymentRows.push(["Deposit paid by", deposit.method]);
  if (paymentRows.length) {
    const h = 65 + paymentRows.length * 44;
    box(edge, y, right - edge, h, 26, "#fff");
    text("Payment methods", pad, y + 47, { size: 34, weight: 800 });
    paymentRows.forEach(([label, value], index) => {
      text(label, pad, y + 88 + index * 44, { color: muted, size: 29 });
      text(value, end, y + 88 + index * 44, { align: "right", size: 30, weight: 750, max: 360 });
    });
    y += h + 16;
  }

  // A real quiet zone and nearest-neighbour expansion keep the QR scannable.
  box(edge, y, right - edge, 276, 27, "#e2eddd");
  const qr = await loadImage(qrDataUrl).catch(() => null);
  if (qr) {
    box(pad, y + 12, 252, 252, 18, "#fff");
    c.imageSmoothingEnabled = false;
    c.drawImage(qr, pad + 14, y + 26, 224, 224);
    c.imageSmoothingEnabled = true;
  }
  const linkX = qr ? pad + 286 : pad;
  text(qr ? "Scan to verify this receipt" : "Open the link sent with this image", linkX, y + 112, { size: 37, weight: 800, max: end - linkX });
  text(`For ${data.customer}`, linkX, y + 158, { size: 29, color: muted, max: end - linkX, shorten: true });
  text(deposit ? "Refunds after checkout aren’t shown here." : "Balance shown at the time of this sale.", linkX, y + 190, { size: 24, color: muted, max: end - linkX });
  y += 314;

  const output = document.createElement("canvas");
  output.width = width;
  output.height = y;
  const out = output.getContext("2d");
  if (!out || y > canvas.height) throw new Error("Receipt image generation is unavailable.");
  out.drawImage(canvas, 0, 0);
  return canvasToPng(output);
}

async function createReceiptPng(
  number: string,
  qrDataUrl: string,
  data: ReceiptImageData,
) {
  if (data.deposit || data.account) return createShareCard(number, qrDataUrl, data);
  return createLegacyReceiptPng(number, qrDataUrl, data);
}

async function createLegacyReceiptPng(number: string, qrDataUrl: string, data: ReceiptImageData) {
  const staging = document.createElement("canvas");
  staging.width = receiptWidth;
  staging.height = 1900 + data.items.length * 190;
  const context = staging.getContext("2d");
  if (!context) throw new Error("Receipt image generation is unavailable.");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, staging.width, staging.height);
  context.fillStyle = "#065f46";
  context.fillRect(0, 0, staging.width, 20);

  let y = 96;
  context.fillStyle = "#1c1917";
  context.font = "700 50px Arial, sans-serif";
  y = drawCenteredText(context, data.businessName, y, contentWidth, 60);

  if (data.businessAddress.trim()) {
    context.fillStyle = "#57534e";
    context.font = "400 27px Arial, sans-serif";
    y = drawCenteredText(
      context,
      data.businessAddress.trim(),
      y + 4,
      contentWidth - 80,
      38,
    );
  }

  if (data.businessPhone.trim()) {
    context.fillStyle = "#57534e";
    context.font = "500 27px Arial, sans-serif";
    y = drawCenteredText(
      context,
      data.businessPhone.trim(),
      y + 2,
      contentWidth,
      38,
    );
  }

  y += 28;
  drawDivider(context, y);
  y += 58;

  context.fillStyle = "#065f46";
  context.font = "700 30px Arial, sans-serif";
  context.textAlign = "center";
  context.fillText(data.title.toUpperCase(), receiptWidth / 2, y);
  y += 52;

  context.fillStyle = "#1c1917";
  context.font = "700 38px Arial, sans-serif";
  context.fillText(number, receiptWidth / 2, y);
  y += 52;

  const statusLabel =
    data.status === "voided"
      ? "VOIDED RECEIPT"
      : data.status === "unpaid"
        ? "SALE RECORDED · PAYMENT PENDING"
        : data.status === "partial"
          ? "BALANCE OUTSTANDING"
          : "PAID IN FULL";
  context.fillStyle =
    data.status === "voided"
      ? "#991b1b"
      : data.status === "partial" || data.status === "unpaid"
        ? "#92400e"
        : "#065f46";
  context.font = "700 27px Arial, sans-serif";
  context.fillText(statusLabel, receiptWidth / 2, y);
  y += 58;

  drawDivider(context, y);
  y += 54;

  context.textAlign = "left";
  context.fillStyle = "#78716c";
  context.font = "600 24px Arial, sans-serif";
  context.fillText("CUSTOMER", sidePadding, y);
  context.fillStyle = "#1c1917";
  context.font = "700 34px Arial, sans-serif";
  const customerLines = wrapLines(context, data.customer, contentWidth);
  y += 43;
  for (const line of customerLines) {
    context.fillText(line, sidePadding, y);
    y += 43;
  }

  y += 14;
  context.fillStyle = "#78716c";
  context.font = "600 24px Arial, sans-serif";
  context.fillText("DATE", sidePadding, y);
  context.textAlign = "right";
  context.fillStyle = "#1c1917";
  context.font = "700 28px Arial, sans-serif";
  context.fillText(data.date, receiptWidth - sidePadding, y);
  y += 54;

  if (!data.tenders?.length && data.status !== "unpaid") {
    y = drawSummaryRow(context, "Paid by", data.method, y);
  }
  if (data.tenders?.length) {
    context.textAlign="left";
    context.fillStyle="#173129";
    context.font="700 25px Arial, sans-serif";
    context.fillText("HOW PAYMENT WAS MADE",sidePadding,y+8);
    y+=50;
    for (const tender of data.tenders) {
      y = drawSummaryRow(context, tender.method, tender.amount, y);
    }
    y += 12;
  }

  if (data.note) {
    context.textAlign = "left";
    context.fillStyle = "#57534e";
    context.font = "400 27px Arial, sans-serif";
    const noteLines = wrapLines(context, data.note, contentWidth);
    for (const line of noteLines) {
      context.fillText(line, sidePadding, y);
      y += 38;
    }
    y += 18;
  }

  if (data.items.length > 0) {
    drawDivider(context, y);
    y += 54;
    context.textAlign = "left";
    context.fillStyle = "#065f46";
    context.font = "700 25px Arial, sans-serif";
    context.fillText("ITEMS", sidePadding, y);
    y += 48;

    for (const item of data.items) {
      const itemStart = y;
      context.textAlign = "left";
      context.fillStyle = "#1c1917";
      context.font = "700 31px Arial, sans-serif";
      const nameLines = wrapLines(context, item.name, 620);
      for (const line of nameLines) {
        context.fillText(line, sidePadding, y);
        y += 40;
      }

      context.textAlign = "right";
      context.font = "700 31px Arial, sans-serif";
      context.fillText(item.amount, receiptWidth - sidePadding, itemStart);

      context.textAlign = "left";
      context.fillStyle = "#57534e";
      context.font = "400 26px Arial, sans-serif";
      context.fillText(item.quantity, sidePadding, y + 2);
      y += 52;

      context.strokeStyle = "#e7e5e4";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(sidePadding, y);
      context.lineTo(receiptWidth - sidePadding, y);
      context.stroke();
      y += 34;
    }
  }

  drawDivider(context, y);
  y += 62;
  if (data.total) y = drawSummaryRow(context, "Sale total", data.total, y);
  y = drawSummaryRow(context, "Amount received", data.amount, y, true);
  y = drawSummaryRow(context, data.balanceLabel, data.balance, y);
  y += 14;

  drawDivider(context, y);
  y += 56;

  try {
    const qr = await loadImage(qrDataUrl);

    const qrSize = 270;
    context.drawImage(qr, (receiptWidth - qrSize) / 2, y, qrSize, qrSize);
    y += qrSize + 38;
    context.fillStyle = "#1c1917";
    context.font = "700 27px Arial, sans-serif";
    context.textAlign = "center";
    context.fillText("Scan to verify this receipt", receiptWidth / 2, y);
    y += 40;
  } catch {
    context.fillStyle = "#57534e";
    context.font = "500 26px Arial, sans-serif";
    context.textAlign = "center";
    context.fillText(
      "Use the verification link shared with this image.",
      receiptWidth / 2,
      y,
    );
    y += 44;
  }

  context.fillStyle = "#78716c";
  context.font = "400 22px Arial, sans-serif";
  context.textAlign = "center";
  context.fillText("Receipt generated by DepotFlow", receiptWidth / 2, y);
  y += 64;

  const output = document.createElement("canvas");
  output.width = receiptWidth;
  output.height = Math.ceil(y);
  const outputContext = output.getContext("2d");
  if (!outputContext)
    throw new Error("Receipt image generation is unavailable.");
  outputContext.fillStyle = "#ffffff";
  outputContext.fillRect(0, 0, output.width, output.height);
  outputContext.drawImage(staging, 0, 0);

  return canvasToPng(output);
}

function downloadBlob(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function receiptFilename(number: string) {
  const safeNumber = number.replace(/[^a-z0-9_-]+/gi, "-");
  return "receipt-" + safeNumber + ".png";
}

function shortReceiptText(
  businessName: string,
  number: string,
  url: string,
) {
  return businessName + " receipt " + number + "\nVerify: " + url;
}

export function ShareReceipt({
  url,
  number,
  qrDataUrl,
  receipt,
}: {
  url: string;
  number: string;
  qrDataUrl: string;
  receipt: ReceiptImageData;
}) {
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!feedback || feedback === longReceiptMessage) return;
    const timeout = window.setTimeout(() => setFeedback(""), 5500);
    return () => window.clearTimeout(timeout);
  }, [feedback]);

  async function fallbackToText() {
    const text = shortReceiptText(receipt.businessName, number, url);
    if (navigator.share) {
      await navigator.share({
        title: "Receipt " + number,
        text,
      });
      setFeedback("Receipt verification details shared.");
      return;
    }

    await navigator.clipboard.writeText(text);
    setFeedback("Receipt verification details copied.");
  }

  async function share() {
    setFeedback("");
    setBusy(true);
    try {
      const blob = await createReceiptPng(number, qrDataUrl, receipt);
      const file = new File([blob], receiptFilename(number), {
        type: "image/png",
      });
      const canShareFile =
        Boolean(navigator.share) &&
        (!navigator.canShare || navigator.canShare({ files: [file] }));

      if (canShareFile && navigator.share) {
        try {
          await navigator.share({
            title: "Receipt " + number,
            text: shortReceiptText(receipt.businessName, number, url),
            files: [file],
          });
          setFeedback("Receipt image shared.");
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError")
            return;
        }
      }

      downloadBlob(blob, receiptFilename(number));
      try {
        await navigator.clipboard.writeText(
          shortReceiptText(receipt.businessName, number, url),
        );
        setFeedback(
          "Your phone could not attach the image automatically. The PNG was saved and the verification link was copied.",
        );
      } catch {
        setFeedback(
          "Your phone could not attach the image automatically. The receipt PNG was saved so you can share it from Photos or Files.",
        );
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (error instanceof ReceiptTooLongError) {
        setFeedback(longReceiptMessage);
        return;
      }
      try {
        await fallbackToText();
      } catch (fallbackError) {
        if (
          fallbackError instanceof DOMException &&
          fallbackError.name === "AbortError"
        )
          return;
        setFeedback(
          "Could not create the receipt image. Open the verification link and share it instead.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function savePng() {
    setFeedback("");
    setBusy(true);
    try {
      const blob = await createReceiptPng(number, qrDataUrl, receipt);
      downloadBlob(blob, receiptFilename(number));
      setFeedback("Receipt PNG saved.");
    } catch (error) {
      setFeedback(error instanceof ReceiptTooLongError ? longReceiptMessage : "Could not create the receipt image.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <button
          className="primary flex min-h-13 w-full items-center justify-center gap-2 rounded-xl text-sm sm:text-base"
          type="button"
          onClick={share}
          disabled={busy}
        >
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>
          </svg>
          {busy ? "Preparing…" : "Share receipt"}
        </button>
        <button
          className="secondary flex min-h-13 w-full items-center justify-center gap-2 rounded-xl text-sm sm:text-base"
          type="button"
          onClick={savePng}
          disabled={busy}
        >
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24"
            fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4"/>
          </svg>
          Save PNG
        </button>
      </div>
      {feedback && (
        <p role="status" aria-live="polite" className="rounded-lg bg-white/80 px-3 py-2 text-sm leading-5 text-emerald-900">
          {feedback}{" "}
          {feedback === longReceiptMessage && <a href={url} className="mt-1 flex min-h-11 items-center font-bold no-underline">Open full receipt <span aria-hidden="true" className="ml-2">→</span></a>}
        </p>
      )}
    </div>
  );
}
