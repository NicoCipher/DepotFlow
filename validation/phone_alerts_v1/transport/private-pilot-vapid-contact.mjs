// Private VAPID contact policy. A subject is signed metadata, never a request destination.
export const PRIVATE_PILOT_PROJECT_URL="https://github.com/NicoCipher/DepotFlow";
export const PRIVATE_PILOT_URL_MODE="public-project-url-v1";
export const PRIVATE_PILOT_MAIL_MODE="public-project-mail-v1";
const publicMailShape=/^mailto:[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u;

export function isPrivatePilotContactMode(mode){
  return mode===PRIVATE_PILOT_URL_MODE||mode===PRIVATE_PILOT_MAIL_MODE;
}
export function isPrivatePilotVapidSubject(subject,mode){
  if(mode===PRIVATE_PILOT_URL_MODE)return subject===PRIVATE_PILOT_PROJECT_URL;
  return mode===PRIVATE_PILOT_MAIL_MODE&&typeof subject==="string"&&subject.length<=180&&
    publicMailShape.test(subject)&&!/[\r\n]/u.test(subject);
}
