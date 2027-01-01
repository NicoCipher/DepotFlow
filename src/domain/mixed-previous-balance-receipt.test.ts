import assert from "node:assert/strict";
import { test } from "node:test";
import { readCheckoutAccountReceipt } from "./account-receipt.ts";
import { readMixedPreviousBalanceLedgerTenders, readMixedPreviousBalanceReceiptTenders } from "./mixed-previous-balance-receipt.ts";

const older = [{method:"cash",amount:150},{method:"pos",amount:150}];
function account(paidSale:number) {
  const data = readCheckoutAccountReceipt({
    bd:1200,saleTotal:8000,paidSale,paidOld:300,collected:paidSale+300,
    cd:8900-paidSale,debtPaymentReference:"OLD-RECEIPT",oldDebtMethod:"mixed",oldDebtTenders:older,
  },8000,paidSale);
  assert.ok(data);
  return data;
}
const rows=[
  {method:"cash",amount:3650,saleAmount:3500,oldDebtAmount:150},
  {method:"pos",amount:1650,saleAmount:1500,oldDebtAmount:150},
  {method:"transfer",amount:2500,saleAmount:2500,oldDebtAmount:0},
];
test("verified mixed old payment and today's three methods remain separate",()=>{
  assert.deepEqual(readMixedPreviousBalanceReceiptTenders([...rows].reverse(),account(7500),"mixed"),{
    drinks:[{method:"cash",amount:3500},{method:"pos",amount:1500},{method:"transfer",amount:2500}],
    oldDebt:older,
  });
});
test("mixed older payments do not mark a one-method or unpaid drink sale as mixed",()=>{
  for(const today of [0,8000]) {
    const value=[{method:"cash",amount:today+150,saleAmount:today,oldDebtAmount:150},
      {method:"pos",amount:150,saleAmount:0,oldDebtAmount:150}];
    const method=today?"cash":"not_recorded";
    assert.deepEqual(readMixedPreviousBalanceReceiptTenders(value,account(today),method),{
      drinks:today?[{method:"cash",amount:today}]:[],oldDebt:older,
    });
    assert.equal(readMixedPreviousBalanceReceiptTenders(value,account(today),"mixed"),null);
  }
});
test("old and drink amounts cannot be relabelled while preserving the grand total",()=>{
  for(const value of [
    rows.slice(1),
    [rows[0],{...rows[1],oldDebtAmount:0,saleAmount:1650},rows[2]],
    [{...rows[0],oldDebtAmount:100,amount:3600},{...rows[1],oldDebtAmount:200,amount:1700},rows[2]],
    [rows[0],{...rows[1],method:"cash"},rows[2]],
    [rows[0],rows[1],{...rows[2],amount:"2500"}],
  ]) assert.equal(readMixedPreviousBalanceReceiptTenders(value,account(7500),"mixed"),null);
});

test("owner record links every positive old amount to the same exact payment",()=>{
  const ledger=rows.map(row=>({sale_id:"sale",method:row.method,sale_amount:row.saleAmount,
    old_debt_amount:row.oldDebtAmount,old_debt_payment_id:row.oldDebtAmount?"payment":null}));
  assert.deepEqual(readMixedPreviousBalanceLedgerTenders(ledger,account(7500),"mixed","sale","payment")?.oldDebt,older);
  assert.equal(readMixedPreviousBalanceLedgerTenders(ledger,account(7500),"mixed","sale","other"),null);
  assert.equal(readMixedPreviousBalanceLedgerTenders(ledger,account(7500),"mixed","other","payment"),null);
  assert.equal(readMixedPreviousBalanceLedgerTenders(ledger.map(row=>({...row,old_debt_payment_id:"payment"})),account(7500),"mixed","sale","payment"),null);
});
