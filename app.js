"use strict";

const strategies = {
  S1: ["固定 35%", "#1e7294"], S2: ["固定 55%", "#7356aa"], S3: ["普通滚动", "#64777e"],
  S4: ["风险自适应", "#bf4b32"], DUAL: ["天气双档", "#258369"]
};
const scenes = {
  notice: "岳阳检修 10 小时", cap18: "限电 18 kW", normal: "正常并网"
};
const ranges = {all: [0, 72], day: [24, 48], notice: [30, 40]};
const timeEnd = "2025-06-15 00:00:00";
const outageStart = "2025-06-13 06:00:00";
const outageEnd = "2025-06-13 16:00:00";
const by = id => document.getElementById(id);
const fmt = (v, digits = 1) => Number(v).toLocaleString("zh-CN", {minimumFractionDigits: digits, maximumFractionDigits: digits});
const seriesIds = Object.keys(strategies);
const chartConfig = {responsive:true, displaylogo:false, scrollZoom:false, modeBarButtonsToRemove:["lasso2d","select2d"]};
const state = {payload:null, run:null, focus:"S4", range:"all", step:0, revision:0};
const defaults = {scene:"notice", capacity:"200", model:"P2", baseline:"S2"};
const getSelected = () => Object.fromEntries(Object.keys(defaults).map(id => [id, by(id).value]));
const strategyLabel = id => id + " " + strategies[id][0];
const snap = v => Math.abs(v) < 1e-5 ? 0 : v;
const signed = (v, digits = 2) => snap(v) === 0 ? "0" : (v < 0 ? "−" : "+") + fmt(Math.abs(v), digits);

function node(tag, value, cls) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (cls) element.className = cls;
  return element;
}

function stat(parent, label, value, detail, cls) {
  const card = node("div", undefined, "stat");
  card.append(node("span", label), node("strong", value, cls), node("small", detail));
  parent.append(card);
}

function renderDecision() {
  const {baseline} = getSelected();
  const proposed = state.run.metrics.find(row => row.strategy === "S4");
  const compare = state.run.metrics.find(row => row.strategy === baseline);
  const difference = key => snap(proposed[key] - compare[key]);
  const cost = difference("adjusted_purchase_cost_cny");
  const shortage = difference("unmet_critical_kwh");
  const reserve = difference("retained_energy_kwh");
  const phrase = (n, unit, verbs) => n === 0 ? verbs[0] : verbs[n > 0 ? 1 : 2] + fmt(Math.abs(n), 2) + " " + unit;
  by("decision").replaceChildren(
    node("strong", "这一工况的取舍"),
    node("p", "与 " + strategyLabel(baseline) + " 相比，S4 " +
         phrase(shortage, "kWh", ["关键缺供相同", "关键缺供多 ", "关键缺供少 "]) + "，" +
         phrase(cost, "元", ["折算购电费相同", "多付 ", "少付 "]) + "，" +
         phrase(reserve, "kWh", ["期末留存相同", "期末多留 ", "期末少留 "]) + "。"));
  const cards = by("metrics");
  cards.replaceChildren();
  const delta = (n, unit) => "较 " + baseline + " " + signed(n) + (n === 0 ? "" : " " + unit);
  stat(cards, "S4 关键缺供", fmt(proposed.unmet_critical_kwh, 2) + " kWh", delta(shortage, "kWh"), shortage > 0 ? "up" : shortage < 0 ? "down" : "");
  stat(cards, "S4 折算购电费", "¥" + fmt(proposed.adjusted_purchase_cost_cny, 2), delta(cost, "元"), cost > 0 ? "up" : cost < 0 ? "down" : "");
  stat(cards, "S4 期末电量", fmt(proposed.retained_energy_kwh) + " kWh", delta(reserve, "kWh"));
  const passed = state.run.metrics.reduce((sum,row) => sum + row.successful, 0);
  const total = state.run.metrics.reduce((sum,row) => sum + row.hours, 0);
  stat(cards, "五组策略求解", passed + " / " + total, "72 小时 · 每组逐小时滚动");
}

function rowButton(row) {
  const b = node("button", strategyLabel(row.strategy));
  b.type = "button";
  b.setAttribute("aria-pressed", String(row.strategy === state.focus));
  b.addEventListener("click", () => {
    state.focus = row.strategy;
    renderTable();
    renderCharts();
    renderHour();
    by("table").querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  });
  return b;
}

function renderTable() {
  const rows = state.run.metrics.map(row => {
    const tr = node("tr");
    tr.classList.toggle("active", row.strategy === state.focus);
    const name = node("td");
    name.append(rowButton(row));
    tr.append(name);
    for (const value of [
      fmt(row.adjusted_purchase_cost_cny, 2),fmt(row.unmet_critical_kwh, 2),
      String(row.unmet_critical_hours),fmt(row.min_soc_end * 100),fmt(row.retained_energy_kwh)
    ]) tr.append(node("td",value));
    return tr;
  });
  by("table").replaceChildren(...rows);
}

function visibleStrategies() {
  return Array.from(by("series").querySelectorAll("input:checked"), v => v.value);
}

function axisColors() {
  return {color:"#3f575b", gridcolor:"#e1ebe6", zerolinecolor:"#c6d8ce", tickfont:{size:11}};
}

function baseLayout() {
  return {
    autosize:true, margin:{l:49,r:13,t:34,b:48}, paper_bgcolor:"#fff",plot_bgcolor:"#fff",
    font:{family:"Microsoft YaHei, system-ui, sans-serif",color:"#30484a",size:12},
    hoverlabel:{bgcolor:"#143e3a",font:{color:"#fff",size:12}},
    legend:{orientation:"h",x:0,y:1.04,yanchor:"bottom",font:{size:10}}
  };
}

function timestamp() {
  return state.run.hourly.S4.time[Number(by("inspect").value)];
}

function markers() {
  const parts = [];
  if (getSelected().scene === "notice") {
    parts.push({type:"rect", xref:"x", yref:"paper", x0:outageStart,x1:outageEnd,y0:0,y1:1,
      line:{width:0}, fillcolor:"#efaa72", opacity:.24, layer:"below"});
  }
  parts.push({type:"line",xref:"x",yref:"paper",x0:timestamp(),x1:timestamp(),y0:0,y1:1,
    line:{color:"#2d6461",width:1.4,dash:"dot"}});
  return parts;
}

function timelineLayout(ytitle, soc) {
  const time = state.run.hourly.S4.time;
  const [first,last] = ranges[state.range];
  return {
    ...baseLayout(), hovermode:"x unified", showlegend:true, shapes:markers(),
    xaxis:{...axisColors(),type:"date",range:[time[first],time[last] ?? timeEnd],tickformat:"%m-%d %H:%M",title:{text:"北京时间"}},
    yaxis:{...axisColors(),title:{text:ytitle}, ...(soc ? {range:[0,100]} : {rangemode:"tozero"})}
  };
}

function line(data, values, label, color, unit, options = {}) {
  return {x:data.time,y:values,name:label,type:"scatter",mode:"lines",
    line:{color,width:2.15,...options},hovertemplate:"%{y:.2f} "+unit+"<extra>"+label+"</extra>"};
}

function selectHour(event) {
  const index = event?.points?.[0]?.pointNumber;
  if (Number.isInteger(index) && index >= 0 && index < 72) {
    by("inspect").value = String(index);
    changeHour();
  }
}

function renderCharts() {
  const run = state.run;
  const revision = ++state.revision;
  const series = visibleStrategies().map(id => line(run.hourly[id],run.hourly[id].soc, id+" "+strategies[id][0],strategies[id][1],"%"));
  if (visibleStrategies().includes("S4")) series.push(line(run.hourly.S4,run.hourly.S4.target,"S4 备用目标","#bf4b32","%",{dash:"dash",width:1.4}));
  if (series.length === 0) {
    const d = run.hourly.S4;
    series.push(line(d,d.soc.map(() => null),"","#fff","%"));
  }
  const d = run.hourly[state.focus];
  by("power-title").textContent = state.focus + " 功率与缺供";
  const power = [
    line(d,d.actual,"模拟光伏","#ad6427","kW"),
    line(d,d.forecast,"首小时预测","#384e68","kW",{dash:"dot"}),
    line(d,d.load,"负荷","#267e68","kW"),
    line(d,d.grid,"购电","#27759a","kW"),
    {x:d.time,y:d.unserved,type:"bar",name:"关键缺供",marker:{color:"#c64e31"},hovertemplate:"%{y:.2f} kW<extra>关键缺供</extra>"}
  ];
  const soc = by("soc");
  const pwr = by("power");
  const a = Plotly.react(soc, series, timelineLayout("SOC (%)",true), chartConfig);
  const b = Plotly.react(pwr,power,timelineLayout("功率 (kW)",false),chartConfig);
  Promise.all([a,b]).then(() => {
    if (revision !== state.revision) return;
    for (const div of [soc,pwr]) {
      div.removeListener("plotly_click",selectHour);
      div.on("plotly_click",selectHour);
    }
  }).catch(error => {
    if(revision === state.revision) by("status").textContent = "图表加载失败。逐时数据与指标表仍可查看。";
    console.error(error);
  });
  renderScatter();
}

function renderScatter() {
  const metric = state.run.metrics;
  const selected = [getSelected().baseline, "S4"];
  const traces = metric.map((r,i) => ({
    x:[r.adjusted_purchase_cost_cny],y:[r.unmet_critical_kwh],type:"scatter",
    mode:"markers+text",text:[r.strategy], textposition:i%2 === 0 ? "top right" : "bottom right",
    marker:{size:selected.includes(r.strategy)?15:11, color:strategies[r.strategy][1],opacity:.88,line:{color:"#fff",width:1}},
    hovertemplate:strategyLabel(r.strategy)+"<br>折算购电费 ¥%{x:.2f}<br>关键缺供 %{y:.2f} kWh<extra></extra>",
    showlegend:false
  }));
  Plotly.react("scatter",traces,{
    ...baseLayout(),margin:{l:61,r:35,t:12,b:59}, hovermode:"closest",
    xaxis:{...axisColors(),title:{text:"折算购电费（元）"}},
    yaxis:{...axisColors(),title:{text:"关键缺供（kWh）"},rangemode:"tozero"}
  },chartConfig);
}

function renderHour() {
  const i = Number(by("inspect").value);
  const d = state.run.hourly[state.focus];
  const time = d.time[i].slice(5,16);
  by("hour-label").textContent = time;
  by("inspect").setAttribute("aria-valuetext",time + " 北京时间");
  const stats = [
    [state.focus + " 小时末 SOC",fmt(d.soc[i])+"%"],["模拟光伏",fmt(d.actual[i])+" kW"],
    ["购电",fmt(d.grid[i])+" kW"],["关键缺供",fmt(d.unserved[i],2)+" kW"]
  ];
  by("hour-values").replaceChildren(...stats.map(([label,value]) => {
    const card=node("div",undefined,"hour-card");
    card.append(node("span",label),node("b",value));
    return card;
  }));
}

function changeHour() {
  if (!state.run) return;
  renderHour();
  for (const id of ["soc","power"]) {
    if (by(id).layout) Plotly.relayout(id,{shapes:markers()});
  }
}

function renderForecast() {
  const rows = state.payload.forecast_validation;
  const peak = Math.max(...rows.map(r => r.mae_kw));
  by("forecast-bars").replaceChildren(...rows.map(row => {
    const bar = node("div",undefined,"bar-row");
    bar.setAttribute("aria-label",row.model+" MAE "+fmt(row.mae_kw,2)+" kW");
    const rail = node("div",undefined,"bar-rail");
    const line = node("i");
    line.style.width = 100*row.mae_kw/peak+"%";
    rail.append(line);
    bar.append(node("strong",row.model),rail,node("span",fmt(row.mae_kw,2)+" kW"));
    return bar;
  }));
}

function show() {
  if (!state.payload) return;
  const {scene,capacity,model} = getSelected();
  const result = state.payload.scenarios[scene + "-" + model + "-" + capacity];
  if (!result) {
    by("status").textContent = "这组工况缺少已校核结果，请调整选择。";
    by("results").hidden = true;
    return;
  }
  state.run = result;
  by("results").hidden = false;
  by("status").textContent = scenes[scene] + " · " + capacity + " kWh · " + model + " · 已求解回放 · 北京时间 UTC+8";
  renderDecision();
  renderTable();
  renderHour();
  renderCharts();
}

function reset() {
  for (const [id,value] of Object.entries(defaults)) by(id).value = value;
  for (const box of by("series").querySelectorAll("input")) box.checked = ["S1","S2","S4"].includes(box.value);
  state.focus = "S4";
  by("inspect").value = "30";
  setRange("all",false);
  show();
}

function setRange(range, render = true) {
  state.range=range;
  for (const b of by("ranges").querySelectorAll("button")) {
    b.setAttribute("aria-pressed",String(b.dataset.range===range));
  }
  const current = Number(by("inspect").value);
  const [first,last] = ranges[range];
  by("inspect").min = first;
  by("inspect").max = last - 1;
  if (current < first || current >= last) by("inspect").value = String(first);
  if (state.run && render) { renderHour(); renderCharts(); }
}

function csv(rows, name) {
  const encode = item => '"' + String(item ?? "").replaceAll('"','""') + '"';
  const content = "\uFEFF" + rows.map(row => row.map(encode).join(",")).join("\r\n");
  const href = URL.createObjectURL(new Blob([content],{type:"text/csv;charset=utf-8"}));
  const a = node("a");
  a.href=href; a.download=name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(href),1000);
}

function exportResult(hourly) {
  if (!state.run) return;
  const {scene,model,capacity} = getSelected();
  const prefix="meiyu_"+scene+"_"+model+"_"+capacity+"kWh_";
  if (!hourly) {
    const rows = [["情景","预测","容量_kWh","策略","折算购电费_元","关键缺供_kWh","缺供小时","最低SOC_pct","期末电量_kWh","求解成功","小时数"]];
    for (const r of state.run.metrics) rows.push([
      scene,model,capacity,r.strategy,r.adjusted_purchase_cost_cny,r.unmet_critical_kwh,r.unmet_critical_hours,
      r.min_soc_end*100,r.retained_energy_kwh,r.successful,r.hours]);
    csv(rows,prefix+"summary.csv");
    return;
  }
  const rows = [["北京时间_小时起点","情景","预测","容量_kWh","策略","小时末SOC_pct","动态备用目标_pct","光伏参考_kW","光伏预测_kW","负荷_kW","购电_kW","关键缺供_kW"]];
  for (const id of seriesIds) {
    const d = state.run.hourly[id];
    d.time.forEach((t,i) => rows.push([t,scene,model,capacity,id,d.soc[i],d.target[i],d.actual[i],d.forecast[i],d.load[i],d.grid[i],d.unserved[i]]));
  }
  csv(rows,prefix+"hourly.csv");
}

const tour = [
  ["先看停电发生在哪里","默认是岳阳公开检修时段。橙色阴影标出 6 月 13 日 06:00–16:00，可以缩放到这 10 小时。","timeline","notice"],
  ["用三个指标一起判断","同工况比较关键缺供、折算购电费和期末电量。期末留存能揭示仅看购电费用时容易忽略的代价。","trade",null],
  ["交代数据和验证边界","预报来自归档资料，岳阳光伏出力和用户侧条件来自仿真。答辩时可以打开来源和复现口径。","evidence",null]
];

function tourStep() {
  by("tour-title").textContent=tour[state.step][0];
  by("tour-body").textContent=tour[state.step][1];
  by("tour-prev").disabled=state.step===0;
  by("tour-next").textContent=state.step===tour.length-1?"完成":"下一步";
}

for (const [id,[label]] of Object.entries(strategies)) {
  const wrapper=node("label");
  const input=node("input");
  input.type="checkbox"; input.value=id; input.checked=["S1","S2","S4"].includes(id);
  input.addEventListener("change",() => { if(state.run) renderCharts(); });
  wrapper.append(input,document.createTextNode(id+" "+label));
  by("series").append(wrapper);
}
for (const id of Object.keys(defaults)) by(id).addEventListener("change", show);
by("reset").addEventListener("click",reset);
by("inspect").addEventListener("input",changeHour);
by("ranges").querySelectorAll("button").forEach(b => b.addEventListener("click",()=>setRange(b.dataset.range)));
by("export-summary").addEventListener("click",()=>exportResult(false));
by("export-hourly").addEventListener("click",()=>exportResult(true));
by("tour-open").addEventListener("click",()=>{state.step=0;tourStep();by("tour").showModal();});
by("tour-close").addEventListener("click",()=>by("tour").close());
by("tour-prev").addEventListener("click",()=>{state.step--;tourStep();});
by("tour-next").addEventListener("click",()=>{if(state.step===tour.length-1)by("tour").close();else{state.step++;tourStep();}});
by("tour-jump").addEventListener("click",()=>{
  const [, , target, range] = tour[state.step];
  by("tour").close();
  if (range && state.run) setRange(range);
  by(target).scrollIntoView();
});

fetch("results.json",{cache:"no-cache"}).then(res=>{
  if (!res.ok) throw new Error("HTTP "+res.status);
  return res.json();
}).then(payload=>{
  if (!payload.scenarios || !Array.isArray(payload.forecast_validation) || typeof Plotly === "undefined") {
    throw new Error("Incomplete dashboard bundle");
  }
  state.payload=payload;
  renderForecast();
  show();
}).catch(error=>{
  by("status").textContent="回放数据加载失败，请刷新页面重试。";
  console.error(error);
});
