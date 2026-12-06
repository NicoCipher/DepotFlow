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
    due: string;
    paidOld: string;
    paidSale: string;
    collected: string;
    cd: string;
    debtPaymentReference: string | null;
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

async function createReceiptPng(
  number: string,
  qrDataUrl: string,
  data: ReceiptImageData,
) {
  const staging = document.createElement("canvas");
  staging.width = receiptWidth;
  // Shared deposit images are a compact summary. The QR always leads to
  // the complete itemized receipt. Size the canvas for bounded labels.
  const shareItems=data.deposit&&data.items.length>5?data.items.slice(0,3):data.items;
  const hiddenItems=data.items.length-shareItems.length;
  staging.height = (data.account ? 2600 : data.deposit ? 3100 : 1900) + shareItems.length * 190;
  const context = staging.getContext("2d");
  if (!context) throw new Error("Receipt image generation is unavailable.");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, staging.width, staging.height);
  context.fillStyle = "#065f46";
  context.fillRect(0, 0, staging.width, 20);

  let y = 96;
  if (data.deposit) {
    context.textAlign = "center";
    context.fillStyle = "#065f46";
    context.font = "700 32px Arial, sans-serif";
    context.fillText("DEPOTFLOW", receiptWidth / 2, y);
    y += 62;
  }
  context.fillStyle = "#1c1917";
  context.font = "700 50px Arial, sans-serif";
  y = drawCenteredText(context, data.businessName, y, contentWidth, 60);

  if (!data.deposit && data.businessAddress.trim()) {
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

  if (!data.deposit && data.businessPhone.trim()) {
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

  if (data.deposit) {
    context.fillStyle="#36594d";
    context.font="600 25px Arial, sans-serif";
    context.textAlign="center";
    context.fillText(`Sale receipt · ${number}`,receiptWidth/2,y+10);
    y += 66;
    if (data.status==="voided") {
      context.fillStyle="#991b1b";
      context.font="700 29px Arial, sans-serif";
      context.fillText("VOIDED RECEIPT",receiptWidth/2,y-12);
      y += 36;
    }
  } else {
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

  }

  if (data.deposit) {
    const left=sidePadding+32, right=receiptWidth-sidePadding-32;
    const voided=data.status==="voided";
    context.fillStyle="#073d32";
    context.fillRect(sidePadding,y-20,contentWidth,158);
    context.textAlign="left";
    context.fillStyle="#c4e7ce";
    context.font="600 30px Arial, sans-serif";
    context.fillText(voided?"Originally received":"Total received",left,y+28);
    context.fillStyle="#ffffff";
    context.font="800 72px Arial, sans-serif";
    context.fillText(data.deposit.totalReceived,left,y+108);
    context.lineWidth=2;
    context.strokeStyle="#397862";
    for(let offset=0;offset<4;offset++){
      context.beginPath();
      context.arc(right+6,y+140,34+offset*19,Math.PI,Math.PI*1.5);
      context.stroke();
    }
    y+=185;
    y=drawSummaryRow(context,"Paid for drinks",data.amount,y);
    y=drawSummaryRow(context,voided?"Original drinks balance":"Still owed for drinks",data.balance,y);
    const limit=contentWidth-64;
    context.font="500 24px Arial, sans-serif";
    const detail=!voided&&data.deposit.empties?.length===1
      ? wrapLines(context,data.deposit.empties[0],limit).slice(0,3)
      : !voided&&data.deposit.empties?.length ? ["See the verified receipt for the empties covered."] : [];
    const stubHeight=123+detail.length*34;
    context.fillStyle="#eaf3eb";
    context.fillRect(sidePadding,y-17,contentWidth,stubHeight);
    context.strokeStyle="#8fb4a2";
    context.setLineDash([11,9]);
    context.beginPath();
    context.moveTo(sidePadding,y-17);
    context.lineTo(receiptWidth-sidePadding,y-17);
    context.stroke();
    context.setLineDash([]);
    context.textAlign="left";
    context.fillStyle="#173129";
    context.font="700 33px Arial, sans-serif";
    context.fillText(voided?"Original deposit":"Refundable deposit",left,y+30);
    context.textAlign="right";
    context.fillText(data.deposit.amount,right,y+30);
    context.textAlign="left";
    context.font="500 24px Arial, sans-serif";
    let detailY=y+68;
    for(const line of detail){ context.fillText(line,left,detailY); detailY+=34; }
    context.fillStyle="#36594d";
    context.fillText("Deposit paid at checkout. Later refunds aren’t shown.",left,detailY+4);
    y+=stubHeight+10;
  }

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

  context.textAlign = "left";
  context.fillStyle = "#78716c";
  context.font = "600 24px Arial, sans-serif";
  context.fillText(data.deposit ? "DRINKS PAYMENT METHOD" : "PAYMENT METHOD", sidePadding, y);
  context.textAlign = "right";
  context.fillStyle = "#1c1917";
  context.font = "700 28px Arial, sans-serif";
  context.fillText(data.method, receiptWidth - sidePadding, y);
  y += 64;
  if (data.deposit) {
    y = drawSummaryRow(context, "Deposit paid by", data.deposit.method, y);
  }
  if (data.tenders?.length) {
    if(data.deposit) {
      context.textAlign="left";
      context.fillStyle="#173129";
      context.font="700 25px Arial, sans-serif";
      context.fillText("HOW DRINKS WERE PAID",sidePadding,y+8);
      y+=50;
    }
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

  if (shareItems.length > 0) {
    drawDivider(context, y);
    y += 54;
    context.textAlign = "left";
    context.fillStyle = "#065f46";
    context.font = "700 25px Arial, sans-serif";
    context.fillText(hiddenItems?"DRINKS · PREVIEW":"ITEMS", sidePadding, y);
    y += 48;

    if (data.deposit) {
      const right = receiptWidth - sidePadding;
      const quantityX = sidePadding + 505;
      const nameWidth = 344;
      const quantityWidth = 270;
      const amountWidth = right - (quantityX + quantityWidth / 2) - 18;

      context.font = "600 24px Arial, sans-serif";
      context.fillStyle = "#36594d";
      context.textAlign = "left";
      context.fillText("Drink", sidePadding, y);
      context.textAlign = "center";
      context.fillText("Quantity", quantityX, y);
      context.textAlign = "right";
      context.fillText("Amount", right, y);
      y += 22;
      drawDivider(context, y);
      y += 43;

      for (const [index,item] of shareItems.entries()) {
        context.textAlign = "left";
        context.fillStyle = "#1c1917";
        context.font = "700 31px Arial, sans-serif";
        const nameLines = wrapLines(context,item.name,nameWidth);
        nameLines.slice(0,2).forEach((line,index)=>{
          context.fillText(fitLabel(context,line,nameWidth,index===1 && nameLines.length>2),sidePadding,y+index*35);
        });

        context.textAlign = "center";
        context.fillStyle = "#57534e";
        context.font = "500 26px Arial, sans-serif";
        const quantityLines = wrapLines(context,item.quantity,quantityWidth);
        quantityLines.forEach((line,index)=>context.fillText(line,quantityX,y+index*35,quantityWidth));

        context.textAlign = "right";
        context.fillStyle = "#1c1917";
        context.font = "700 31px Arial, sans-serif";
        context.fillText(item.amount,right,y,amountWidth);

        y += (Math.max(Math.min(nameLines.length,2),quantityLines.length)-1)*35 + 21;
        if (index < shareItems.length - 1) {
          drawDivider(context,y);
          y += 43;
        } else {
          y += 14;
        }
      }
    } else for (const item of shareItems) {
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

  if(hiddenItems){
    context.textAlign="left";
    context.fillStyle="#36594d";
    context.font="600 25px Arial, sans-serif";
    context.fillText(`+${hiddenItems} more drinks · Scan for the full list`,sidePadding,y+10);
    y+=50;
  }

  drawDivider(context, y);
  y += 62;

  if (data.account) {
    y = drawSummaryRow(context, "Previous balance (B/D)", data.account.bd, y);
    y = drawSummaryRow(context, "Today's sale", data.account.saleTotal, y);
    y = drawSummaryRow(context, "Total amount due", data.account.due, y);
    y = drawSummaryRow(context, "Paid toward old debt", "−" + data.account.paidOld, y);
    y = drawSummaryRow(context, "Paid toward today's sale", "−" + data.account.paidSale, y);
    y += 10;
    drawDivider(context, y);
    y += 54;
    y = drawSummaryRow(context, "Total collected now", data.account.collected, y, true);
    y = drawSummaryRow(context, "Balance C/D", data.account.cd, y, true);
    if (data.account.debtPaymentReference) {
      context.textAlign = "left";
      context.fillStyle = "#57534e";
      context.font = "500 22px Arial, sans-serif";
      context.fillText("Old-debt payment ref: " + data.account.debtPaymentReference, sidePadding, y + 4);
      y += 50;
    }
    y += 14;
  } else if (data.deposit) {
    if (data.total) y = drawSummaryRow(context, "Drinks total", data.total, y);
  } else {
    if (data.total) {
      y = drawSummaryRow(context, "Sale total", data.total, y);
    }
    y = drawSummaryRow(context, "Amount received", data.amount, y, true);
    y = drawSummaryRow(context, data.balanceLabel, data.balance, y);
    y += 14;
  }

  drawDivider(context, y);
  y += 56;

  try {
    const qr = await loadImage(qrDataUrl);
    if (data.deposit) {
      const qrSize=198;
      context.drawImage(qr,sidePadding,y,qrSize,qrSize);
      context.textAlign="left";
      context.fillStyle="#173129";
      context.font="700 29px Arial, sans-serif";
      context.fillText("Scan to verify this receipt",sidePadding+qrSize+28,y+78);
      context.fillStyle="#57534e";
      context.font="500 24px Arial, sans-serif";
      context.fillText("See the saved sale on DepotFlow.",sidePadding+qrSize+28,y+119);
      y+=qrSize+28;
    } else {
      const qrSize = 270;
      context.drawImage(qr, (receiptWidth - qrSize) / 2, y, qrSize, qrSize);
      y += qrSize + 38;
      context.fillStyle = "#1c1917";
      context.font = "700 27px Arial, sans-serif";
      context.textAlign = "center";
      context.fillText("Scan to verify this receipt", receiptWidth / 2, y);
      y += 40;
    }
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
    if (!feedback) return;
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
    } catch {
      setFeedback("Could not create the receipt image.");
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
          {feedback}
        </p>
      )}
    </div>
  );
}
