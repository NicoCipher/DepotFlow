import assert from "node:assert/strict";
import { test } from "node:test";
import { depositAgreementReceiptTerms, readDepositReceiptPayment } from "./deposit-receipt-payment.ts";
import { sameSaleDepositAgreement } from "./sale-deposit-quote.ts";

test("owner receipt, customer receipt and shared image use the original custom amount and agreement",()=>{
  const agreement={pricing:"custom",refundPolicy:"per-piece",customAmount:5001} as const;
  const amounts={total:8000,paid:8000,balance:0};
  const payment={amount:5001,method:"transfer",agreement};
  const owner=readDepositReceiptPayment({...amounts,deposit:payment});
  const customer=readDepositReceiptPayment({...amounts,deposit:{...payment,original_empties:[{drink:"Fixture",crates:1,bottles:20}]}});
  assert.equal(owner?.totalReceived,13001);
  assert.deepEqual(customer,owner);
  assert.deepEqual(depositAgreementReceiptTerms(owner?.deposit.agreement),{pricing:"Custom amount",refund:"As each piece returns"});
  assert.equal(sameSaleDepositAgreement(owner?.deposit.agreement,customer?.deposit.agreement),true);
  assert.equal(sameSaleDepositAgreement(owner?.deposit.agreement,{...agreement,refundPolicy:"complete-set"}),false);
  assert.equal(sameSaleDepositAgreement(owner?.deposit.agreement,undefined),false);
  assert.equal(readDepositReceiptPayment({...amounts,deposit:{...payment,amount:5000}}),null);
});

test("standard receipt states its original agreement but a legacy receipt invents no policy",()=>{
  assert.deepEqual(depositAgreementReceiptTerms({pricing:"fixed",refundPolicy:"complete-set"}),{
    pricing:"Standard prices",refund:"When the matching set returns",
  });
  const legacy=readDepositReceiptPayment({total:8000,paid:8000,balance:0,deposit:{amount:6000,method:"cash"}});
  assert.equal(legacy?.totalReceived,14000);
  assert.equal(depositAgreementReceiptTerms(legacy?.deposit.agreement),undefined);
  assert.equal(sameSaleDepositAgreement(legacy?.deposit.agreement,undefined),true);
});
