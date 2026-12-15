"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { PHONE_ALERT_ENROLL, PHONE_ALERT_SCOPE, PHONE_ALERT_WORKER } from "@/domain/phone-alert-enrollment";

function keyBytes(publicKey:string){
  return Uint8Array.from(atob(publicKey.replace(/-/g,"+").replace(/_/g,"/")+"="),c=>c.charCodeAt(0));
}

// SSR cannot receive a user gesture. Keep the controls inert until this
// client component is actually hydrated, without requesting permission.
const subscribeHydration=()=>()=>{};
const clientHydrated=()=>true;
const serverHydrated=()=>false;

export function PhoneAlertEnrollment({depotId,applicationServerKey,initiallyOn}:{
  depotId:string;applicationServerKey:string;initiallyOn:boolean;
}){
  const hydrated=useSyncExternalStore(subscribeHydration,clientHydrated,serverHydrated);
  const [on,setOn]=useState(initiallyOn);
  const [held,setHeld]=useState(false);
  const [working,setWorking]=useState(false);
  const [note,setNote]=useState("");
  const busy=useRef(false);
  const heldNote="Phone alerts weren’t confirmed. Check again or turn them off.";
  const exactScope=()=>new URL(PHONE_ALERT_SCOPE,window.location.origin).href;
  const exactScript=()=>new URL(PHONE_ALERT_WORKER,window.location.origin).href;

  async function enable(){
    if(!hydrated||busy.current||on||held||!navigator.userActivation?.isActive)return;
    busy.current=true;setWorking(true);setNote("");
    let subscriptionStarted=false;
    try{
      if(!window.isSecureContext||!("serviceWorker" in navigator)||!("Notification" in window)||!("PushManager" in window)){
        setNote("This browser can’t enable phone alerts.");return;
      }
      if(Notification.permission==="denied"){setNote("Phone alerts are blocked in this browser.");return;}
      const registration=await navigator.serviceWorker.register(PHONE_ALERT_WORKER,{scope:PHONE_ALERT_SCOPE,updateViaCache:"none"});
      for(let i=0;i<20&&registration.active?.state!=="activated";i++)await new Promise(resolve=>setTimeout(resolve,100));
      if(registration.scope!==exactScope()||registration.active?.state!=="activated"||
        registration.active.scriptURL!==exactScript()){
        setNote("The alert worker isn’t ready. Tap Enable again.");return;
      }
      // A worker or permission prompt may outlive the original user gesture.
      const retained=await registration.pushManager.getSubscription();
      if(retained){setHeld(true);setNote("An existing subscription could not be verified. No new enrollment was made.");return;}
      if(!navigator.userActivation.isActive){setNote("Tap Enable again to continue.");return;}
      let permission:NotificationPermission=Notification.permission;
      if(permission==="default")permission=await Notification.requestPermission();
      if(permission!=="granted"){setNote("Phone alerts are off. Permission wasn’t granted.");return;}
      if(!navigator.userActivation.isActive){setNote("Tap Enable again to finish.");return;}
      subscriptionStarted=true;
      const subscription=await registration.pushManager.subscribe({
        userVisibleOnly:true,applicationServerKey:keyBytes(applicationServerKey),
      });
      // Never store the subscription in state, browser storage or receipts.
      const response=await fetch(PHONE_ALERT_ENROLL,{
        method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",
        headers:{"Content-Type":"application/json","X-DepotFlow-Depot":depotId},
        body:JSON.stringify(subscription.toJSON()),
      });
      if(response.status===204){setOn(true);setNote("Phone alerts are on for this device.");}
      else{setHeld(true);setNote(heldNote);}
    }catch{
      if(subscriptionStarted){setHeld(true);setNote(heldNote);}
      else setNote("Phone alerts couldn’t be enabled.");
    }finally{busy.current=false;setWorking(false);}
  }

  async function disable(){
    if(!hydrated||busy.current||(!on&&!held))return;
    busy.current=true;setWorking(true);setNote("");
    try{
      const response=await fetch(PHONE_ALERT_ENROLL,{
        method:"DELETE",credentials:"same-origin",redirect:"error",cache:"no-store",
        headers:{"X-DepotFlow-Depot":depotId},
      });
      if(response.status===204){setOn(false);setHeld(false);setNote("Phone alerts are off for this device.");}
      else{setHeld(true);setNote(heldNote);}
      // No browser unsubscribe/unregister: this origin may share a binding.
    }catch{setHeld(true);setNote(heldNote);}
    finally{busy.current=false;setWorking(false);}
  }

  return <section aria-label="Phone alerts" className="mx-auto max-w-6xl space-y-2 pb-6">
    <h2 className="font-extrabold">Phone alerts</h2>
    <p className="text-sm text-stone-600">Choose whether this device can receive DepotFlow alerts.</p>
    {on||held
      ? <button type="button" className="depot-flow-control min-h-11" onClick={disable} disabled={!hydrated||working}>Turn off phone alerts</button>
      : <button type="button" className="depot-flow-control min-h-11" onClick={enable} disabled={!hydrated||working}>Enable phone alerts</button>}
    {note&&<p role="status" className="text-sm">{note}</p>}
  </section>;
}
