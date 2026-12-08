import { describe, expect, it } from "vitest";
import type { WorkflowGraphNode } from "@/lib/contracts/workflow-graph";
import { nextScheduleRun, scheduleBucket } from "./schedule";
const node=(config:Record<string,unknown>):WorkflowGraphNode=>({id:"schedule",name:"Schedule",type:"schedule",position:{x:0,y:0},config});
describe("workflow schedule",()=>{
 it("matches deterministic minute intervals",()=>{const now=new Date("2026-09-15T05:30:00Z");expect(scheduleBucket(node({mode:"interval",everyMinutes:15}),now,"UTC")).toBeTruthy();expect(scheduleBucket(node({mode:"interval",everyMinutes:7}),now,"UTC")).toBeNull();});
 it("matches five-field cron in the configured timezone",()=>{const now=new Date("2026-09-15T05:30:00Z");expect(scheduleBucket(node({mode:"cron",cron:"30 12 * * *",timezone:"Asia/Jakarta"}),now,"UTC")).toContain("Asia/Jakarta");expect(scheduleBucket(node({mode:"cron",cron:"31 12 * * *",timezone:"Asia/Jakarta"}),now,"UTC")).toBeNull();});
 it("rejects malformed cron fields",()=>expect(()=>scheduleBucket(node({mode:"cron",cron:"* * *"}),new Date(),"UTC")).toThrow("5 fields"));
 it("has one immutable occurrence before, at and after the specified instant",()=>{
  const config={mode:"runAt",runAt:"2026-10-19T09:00:30+07:00",missedPolicy:"run_once"};
  expect(scheduleBucket(node(config),new Date("2026-10-19T02:00:29.999Z"))).toBeNull();
  const id=scheduleBucket(node(config),new Date("2026-10-19T02:00:30Z"));expect(id).toBe("runAt:2026-10-19T02:00:30.000Z");
  expect(scheduleBucket(node(config),new Date("2027-01-01T00:00:00Z"))).toBe(id);
  expect(scheduleBucket(node({...config,runAt:"2026-10-19T02:00:30Z",timezone:"America/New_York"}),new Date("2027-01-01T00:00:00Z"))).toBe(id);
 });
 it("keeps legacy AND and makes new cron OR explicit for restricted day fields",()=>{
  const config={mode:"cron",cron:"0 9 1 * 1",timezone:"UTC"};
  expect(scheduleBucket(node(config),new Date("2026-10-01T09:00:00Z"))).toBeNull();
  expect(scheduleBucket(node({...config,dayMatch:"and"}),new Date("2027-02-01T09:00:00Z"))).toBeTruthy();
  for(const at of ["2026-10-01T09:00:00Z","2026-10-05T09:00:00Z"])expect(scheduleBucket(node({...config,dayMatch:"or"}),new Date(at))).toBeTruthy();
  expect(scheduleBucket(node({...config,dayMatch:"or"}),new Date("2026-10-06T09:00:00Z"))).toBeNull();
  expect(scheduleBucket(node({...config,cron:"0 9 * * 1",dayMatch:"or"}),new Date("2026-10-06T09:00:00Z"))).toBeNull();
 });
 it("uses real timezone instants across skipped and repeated daylight-saving hours",()=>{
  const config={mode:"cron",cron:"30 2 * * *",timezone:"America/New_York"};
  expect(scheduleBucket(node(config),new Date("2026-03-08T07:30:00Z"))).toBeNull();
  const repeated={...config,cron:"30 1 * * *"},first=scheduleBucket(node(repeated),new Date("2026-11-01T05:30:00Z")),second=scheduleBucket(node(repeated),new Date("2026-11-01T06:30:00Z"));
  expect(first).toBeTruthy();expect(second).toBeTruthy();expect(second).not.toBe(first);
 });
 it("rejects malformed later cron fields even when the minute would not match",()=>expect(()=>scheduleBucket(node({mode:"cron",cron:"0 0 99 * *"}),new Date("2026-10-19T02:01:00Z"))).toThrow("cron field"));

 describe("next scheduled run preview",()=>{
  const next=(config:Record<string,unknown>,now:string,zone="UTC")=>nextScheduleRun(node(config),new Date(now),zone);
  it("advances interval cadences to the next whole minute the scheduler fires on",()=>{
   expect(next({mode:"interval",everyMinutes:15},"2026-09-15T05:30:00Z")).toBe("2026-09-15T05:45:00.000Z");
   expect(next({mode:"interval",everyMinutes:15},"2026-09-15T05:45:30Z")).toBe("2026-09-15T06:00:00.000Z");
   expect(next({mode:"interval",everyMinutes:7},"2026-09-15T05:30:00Z")).toBe("2026-09-15T05:32:00.000Z");
  });
  it("returns the saved instant once and never again after a one-shot passed",()=>{
   const config={mode:"runAt",runAt:"2026-10-19T09:00:30+07:00",missedPolicy:"run_once"};
   expect(next(config,"2026-10-19T02:00:29.999Z")).toBe("2026-10-19T02:00:30.000Z");
   expect(next(config,"2026-10-19T02:00:30Z")).toBeNull();
  });
  it("resolves the next daily cron minute in the configured timezone",()=>{
   expect(next({mode:"cron",cron:"0 1 * * *",timezone:"Asia/Jakarta"},"2026-12-07T17:30:00Z")).toBe("2026-12-07T18:00:00.000Z");
   expect(next({mode:"cron",cron:"30 8 * * 1",timezone:"Asia/Jakarta"},"2026-12-06T23:00:00Z")).toBe("2026-12-07T01:30:00.000Z");
   expect(next({mode:"cron",cron:"30 8 * * 1",timezone:"Asia/Jakarta"},"2026-12-07T02:00:00Z")).toBe("2026-12-14T01:30:00.000Z");
  });
  it("agrees with scheduleBucket minute by minute, including a half-hour offset zone mid-DST",()=>{
   // Australia/Lord_Howe is +10:30 with a 30-minute DST shift, so 02:30 local can land at both
   // :00 and :30 inside one UTC hour. A purely arithmetic candidate skipped the real fire there.
   const oracle=(config:Record<string,unknown>,from:string,horizon:number,zone="UTC")=>{
    const start=Math.floor(Date.parse(from)/60000);
    for(let step=1;step<=horizon;step+=1){const at=new Date((start+step)*60000);if(scheduleBucket(node(config),at,zone))return at.toISOString();}
    return null;
   };
   for(const [config,from] of [
    [{mode:"cron",cron:"30 2 * * *",timezone:"Australia/Lord_Howe"},"2026-10-03T15:00:00Z"],
    [{mode:"cron",cron:"30 2 * * *",timezone:"Australia/Lord_Howe"},"2026-10-03T15:20:00Z"],
    [{mode:"cron",cron:"0 1 * * *",timezone:"Australia/Lord_Howe"},"2027-04-03T13:00:00Z"],
    [{mode:"cron",cron:"30 1 * * *",timezone:"America/New_York"},"2026-11-01T04:00:00Z"],
    [{mode:"cron",cron:"30 2 * * *",timezone:"America/New_York"},"2026-03-08T05:00:00Z"],
    [{mode:"cron",cron:"15 5 * * *",timezone:"Asia/Kathmandu"},"2026-12-07T00:00:00Z"],
   ] as const){
    const preview=nextScheduleRun(node(config),new Date(from));
    expect(preview).toBe(oracle(config,from,60*24*3));
   }
  });
  it("advances the fold correctly and still reports each repeated hour exactly once",()=>{
   const config={mode:"cron",cron:"30 1 * * *",timezone:"America/New_York"};
   expect(next({ ...config },"2026-11-01T04:00:00Z")).toBe("2026-11-01T05:30:00.000Z");
   expect(next({ ...config },"2026-11-01T05:31:00Z")).toBe("2026-11-01T06:30:00.000Z");
   expect(next({ ...config },"2026-11-01T06:31:00Z")).toBe("2026-11-02T06:30:00.000Z");
  });
  it("skips a nonexistent local time on the spring-forward day and resumes the next day",()=>{
   expect(next({mode:"cron",cron:"30 2 * * *",timezone:"America/New_York"},"2026-03-08T05:00:00Z")).toBe("2026-03-09T06:30:00.000Z");
  });
  it("rolls over month and year boundaries with the cron day field",()=>{
   expect(next({mode:"cron",cron:"0 0 1 * *",timezone:"Asia/Jakarta"},"2026-12-31T20:00:00Z")).toBe("2027-01-31T17:00:00.000Z");
   expect(next({mode:"cron",cron:"0 0 1 1 *",timezone:"UTC"},"2026-03-01T00:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
  });
  it("agrees with scheduleBucket: the previewed minute fires and no earlier minute does",()=>{
   for(const config of [{mode:"cron",cron:"0 9 1 * 1",timezone:"UTC",dayMatch:"or"},{mode:"cron",cron:"*/20 6-8 * * *",timezone:"America/New_York"}]){
    const now=new Date("2026-10-01T05:00:00Z"), at=nextScheduleRun(node(config),now);
    expect(at).toBeTruthy();
    const instant=new Date(at!); expect(scheduleBucket(node(config),instant)).toBeTruthy();
    for(let step=1;step<=180;step+=1){const probe=new Date(now.getTime()+step*60000);if(probe.getTime()>=instant.getTime())break;expect(scheduleBucket(node(config),probe)).toBeNull();}
   }
  });
 });
});
