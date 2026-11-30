import { onlineAuth } from './online-auth.mjs';

// One recipient channel per viewed room. Reconnect timers never fetch HTTP;
// only SUBSCRIBED, a new commit version or an explicit request reconciles state.
export function createQuietSync({ auth=onlineAuth, onSignal=()=>{}, onReconcile=()=>{}, onConnection=()=>{},
  schedule=setTimeout, cancel=clearTimeout, random=Math.random }={}) {
  let room=null, active=true, visible=true, online=true, generation=0, connected=false;
  let cleanup, aborter, retryTimer, debounce, chain=Promise.resolve(), failures=0;
  let seen={room_changed:-1,match_changed:-1}, delivered={...seen}, wanted={...seen};
  const desired=()=>active&&visible&&online&&room;
  function halt(){generation++;connected=false;aborter?.abort();aborter=null;cancel(retryTimer);cancel(debounce);
    retryTimer=debounce=undefined;
    chain=chain.then(async()=>{if(cleanup){const stop=cleanup;cleanup=null;await stop();}}).catch(()=>{});
  }
  function flush(){debounce=undefined;for(const kind of Object.keys(wanted))if(wanted[kind]>Math.max(seen[kind],delivered[kind])){
    delivered[kind]=wanted[kind];onSignal({kind,version:wanted[kind]});
  }}
  function reconnect(){
    halt();if(!desired())return;
    const gen=generation, id=room;aborter=new AbortController();const signal=aborter.signal;
    onConnection(false);
    const fail=()=>{if(gen!==generation)return;halt();onConnection(false);if(desired())retryTimer=schedule(reconnect,Math.min(30000,1000*2**Math.min(failures++,5))*(.8+random()*.4));};
    chain=chain.then(async()=>{
      if(gen!==generation||!desired())return;
      try{
        const stop=await auth.watchRoom(id,{signal,onSignal:hint=>{
          if(gen!==generation||!connected)return;
          if(hint.version<=Math.max(seen[hint.kind]??-1,delivered[hint.kind]??-1))return;
          wanted[hint.kind]=Math.max(wanted[hint.kind]??-1,hint.version);
          if(debounce===undefined)debounce=schedule(flush,80);
        },onStatus:status=>{
          if(gen!==generation)return;
          if(status==='SUBSCRIBED'){if(connected)return;connected=true;failures=0;onConnection(true);onReconcile();}
          else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status))fail();
        }});
        if(gen!==generation)await stop();else cleanup=stop;
      }catch{fail();}
    });
  }
  return {
    update(id,versions={}){
      if(id!==room){halt();room=id;seen={room_changed:-1,match_changed:-1};delivered={...seen};wanted={...seen};if(desired())reconnect();}
      for(const kind of Object.keys(seen))if(Number.isSafeInteger(versions[kind]))seen[kind]=Math.max(seen[kind],versions[kind]);
    },
    start(){if(active)return;active=true;reconnect();},
    stop(){active=false;halt();},
    setVisible(value){if(visible===value)return;visible=value;reconnect();},
    setOnline(value){if(online===value)return;online=value;reconnect();},
    retry:reconnect,
    get connected(){return connected;},
  };
}
