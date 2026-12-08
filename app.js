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
const forecastStart = 30;
const forecastHours = 24;
const by = id => document.getElementById(id);
const fmt = (v, digits = 1) => Number(v).toLocaleString("zh-CN", {minimumFractionDigits: digits, maximumFractionDigits: digits});
const seriesIds = Object.keys(strategies);
const chartConfig = {responsive:true, displaylogo:false, scrollZoom:false, modeBarButtonsToRemove:["lasso2d","select2d"]};
const state = {
  payload:null, context:null, run:null, caseKey:null, focus:"S4", range:"all", step:0, revision:0,
  layer:"pv", forecastRevision:0, playback:null
};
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

function outageBand() {
  return {type:"rect", xref:"x", yref:"paper", x0:outageStart,x1:outageEnd,y0:0,y1:1,
    line:{width:0}, fillcolor:"#efaa72", opacity:.24, layer:"below"};
}

function cursor(time) {
  return {type:"line",xref:"x",yref:"paper",x0:time,x1:time,y0:0,y1:1,
    line:{color:"#2d6461",width:1.4,dash:"dot"}};
}

function markers() {
  const parts = [];
  if (getSelected().scene === "notice") parts.push(outageBand());
  parts.push(cursor(timestamp()));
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
  if (Number.isInteger(index) && index >= 0 && index < 72) goToHour(index);
}

function goToHour(index) {
  pausePlayback();
  if (!state.run) { renderForecastHour(); return; }
  const [start,end] = ranges[state.range];
  const expandsRange = index < start || index >= end;
  if (expandsRange) setRange("all",false);
  by("inspect").value = String(index);
  changeHour();
  if (expandsRange) renderCharts();
}

function renderCharts() {
  if (typeof Plotly === "undefined") return;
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
    line(d,d.forecast,"逐小时滚动首步预测","#384e68","kW",{dash:"dot"}),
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
  const {baseline,scene} = getSelected();
  const d = state.run.hourly.S4;
  const time = d.time[i].slice(5,16);
  by("hour-label").textContent = time;
  by("inspect").setAttribute("aria-valuetext",time + " 北京时间");
  const context = [["滚动首步预测",d.forecast[i]],["模拟光伏",d.actual[i]],["负荷",d.load[i]]];
  const condition = scene === "notice" && d.time[i] >= outageStart && d.time[i] < outageEnd
    ? "检修时段" : scene === "notice" ? "检修窗口外" : scenes[scene];
  by("hour-context").replaceChildren(node("strong",condition), ...context.map(
    ([label,value]) => node("span",label + " " + fmt(value,2) + " kW")));
  by("hour-values").replaceChildren(...["S4",baseline].map(id => {
    const data = state.run.hourly[id];
    const battery = state.context?.battery[state.caseKey]?.[id]?.[i];
    const card = node("article",undefined,"compare-card");
    card.style.setProperty("--strategy-accent",strategies[id][1]);
    card.append(node("h3",strategyLabel(id)));
    const metrics = node("dl");
    metrics.append(
      valueRow("小时末 SOC",fmt(data.soc[i],2)+"%"),
      valueRow("关键缺供",fmt(data.unserved[i],2)+" kW"),
      valueRow("购电",fmt(data.grid[i],2)+" kW")
    );
    if (battery) metrics.append(valueRow("电池充电 / 放电",battery.map(value => fmt(value,2)).join(" / ")+" kW"));
    card.append(metrics);
    return card;
  }));
  if (state.context && i >= forecastStart && i < forecastStart + forecastHours) {
    by("forecast-hour").value = String(i - forecastStart);
    renderForecastHour();
  }
}

function changeHour() {
  if (!state.run) return;
  renderHour();
  if (typeof Plotly !== "undefined") {
    for (const id of ["soc","power"]) {
      if (by(id).layout) Plotly.relayout(id,{shapes:markers()});
    }
  }
}

function valueRow(label,value) {
  const row = node("div");
  row.append(node("dt",label),node("dd",value));
  return row;
}

function renderForecastHour() {
  const index = Number(by("forecast-hour").value);
  const [time,p2,p1,reference] = state.context.forecast[index];
  const [irradiance,rain,cloud] = state.context.weather[forecastStart + index];
  by("forecast-hour").setAttribute("aria-valuetext",time.slice(5,16)+" 北京时间");
  by("forecast-time").textContent = time.slice(5,16) + " · 北京时间";
  const values = state.layer === "weather"
    ? [["ERA5 辐照",fmt(irradiance,1)+" W/m²"],["ERA5 降雨",fmt(rain,2)+" mm"],["ERA5 云量",fmt(cloud,1)+"%"]]
    : [["P2 预测",fmt(p2,2)+" kW"],["P1 预测",fmt(p1,2)+" kW"],["模拟参考",fmt(reference,2)+" kW"],
       ["P2 与 P1 差值",signed(p2-p1)+" kW"]];
  const list = node("dl");
  list.append(...values.map(([label,value]) => valueRow(label,value)));
  by("forecast-values").replaceChildren(list);
  const chart = by("forecast-plot");
  if (chart.layout) Plotly.relayout(chart,{shapes:[outageBand(),cursor(time)]});
  for (const [rowIndex,row] of Array.from(by("forecast-data").querySelectorAll("tbody tr")).entries()) {
    row.classList.toggle("current-hour",rowIndex === index);
  }
}

async function drawForecast() {
  const revision = ++state.forecastRevision;
  const rows = state.context.forecast;
  const data = {time:rows.map(row => row[0])};
  const index = Number(by("forecast-hour").value);
  const weather = state.context.weather.slice(forecastStart,forecastStart + forecastHours);
  const showWeather = state.layer === "weather";
  const traces = showWeather ? [
    {x:data.time,y:weather.map(row => row[1]),type:"bar",name:"ERA5 降雨",yaxis:"y2",
      marker:{color:"#96c3db"},hovertemplate:"%{y:.2f} mm<extra>ERA5 降雨</extra>"},
    line(data,weather.map(row => row[0]),"ERA5 辐照","#a35a24","W/m²")
  ] : [
    line(data,rows.map(row => row[1]),"P2 · ECMWF 归档","#17685a","kW"),
    line(data,rows.map(row => row[2]),"P1 · XGBoost","#705ca7","kW",{dash:"dash"}),
    line(data,rows.map(row => row[3]),"ERA5 模拟参考","#a35a24","kW",{dash:"dot"})
  ];
  for (const trace of traces) if (trace.type === "scatter") trace.mode = "lines+markers";
  const chart = by("forecast-plot");
  await Plotly.react(chart,traces,{
    ...baseLayout(),margin:{l:54,r:showWeather ? 57 : 16,t:32,b:45},hovermode:"x unified",
    shapes:[outageBand(),cursor(data.time[index])],
    xaxis:{...axisColors(),type:"date",tickformat:"%H:%M",nticks:6,title:"北京时间"},
    yaxis:{...axisColors(),title:showWeather ? "辐照 (W/m²)" : "光伏功率 (kW)",rangemode:"tozero"},
    ...(showWeather ? {yaxis2:{title:"降雨 (mm)",overlaying:"y",side:"right",rangemode:"tozero",showgrid:false}} : {})
  },chartConfig);
  if (revision !== state.forecastRevision) return;
  chart.removeListener("plotly_click",selectForecastHour);
  chart.on("plotly_click",selectForecastHour);
  by("forecast-layer-note").textContent = showWeather
    ? "气象图层为岳阳 ERA5 网格（29.25°N、113.25°E）的历史回放。"
    : "此图的一次起报预测覆盖 24 小时。下方调度曲线使用各小时重新起报的首步预测。";
  renderForecastHour();
}

function selectForecastHour(event) {
  const index = event?.points?.[0]?.pointNumber;
  if (Number.isInteger(index) && index >= 0 && index < forecastHours) {
    by("forecast-hour").value = String(index);
    goToHour(forecastStart + index);
  }
}

function pausePlayback() {
  if (state.playback === null) return;
  window.clearInterval(state.playback);
  state.playback = null;
  by("playback-toggle").textContent = "播放";
}

function togglePlayback() {
  if (state.playback !== null) { pausePlayback(); return; }
  const control = by("inspect");
  if (Number(control.value) >= Number(control.max)) {
    control.value = control.min;
    changeHour();
  }
  by("playback-toggle").textContent = "暂停";
  state.playback = window.setInterval(() => {
    const next = Number(control.value) + 1;
    control.value = String(next);
    changeHour();
    if (next >= Number(control.max)) pausePlayback();
  },900);
}

function renderValidation() {
  const rows = state.payload.forecast_validation;
  const peak = Math.max(...rows.map(r => r.mae_kw));
  by("forecast-bars").replaceChildren(...rows.map(row => {
    const bar = node("div",undefined,"bar-row");
    bar.setAttribute("aria-label",row.model+" MAE "+fmt(row.mae_kw,2)+" kW，RMSE "+fmt(row.rmse_kw,2)+" kW");
    const rail = node("div",undefined,"bar-rail");
    const line = node("i");
    line.style.width = 100*row.mae_kw/peak+"%";
    rail.append(line);
    bar.append(node("strong",row.model),rail,node("span","MAE "+fmt(row.mae_kw,2)+"  /  RMSE "+fmt(row.rmse_kw,2)));
    return bar;
  }));
}

function show() {
  if (!state.payload) return;
  const {scene,capacity,model} = getSelected();
  const key = scene + "-" + model + "-" + capacity;
  const result = state.payload.scenarios[key];
  if (!result) {
    by("status").textContent = "这组工况缺少已校核结果，请调整选择。";
    by("results").hidden = true;
    return;
  }
  state.run = result;
  state.caseKey = key;
  by("results").hidden = false;
  by("status").textContent = scenes[scene] + " · " + capacity + " kWh · " + model + " · 已求解回放 · 北京时间 UTC+8";
  renderDecision();
  renderTable();
  renderHour();
  renderCharts();
}

function reset() {
  pausePlayback();
  for (const [id,value] of Object.entries(defaults)) by(id).value = value;
  for (const box of by("series").querySelectorAll("input")) box.checked = ["S1","S2","S4"].includes(box.value);
  state.focus = "S4";
  by("inspect").value = "30";
  setRange("all",false);
  show();
}

function setRange(range, render = true) {
  pausePlayback();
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
  const rows = [["北京时间_小时起点","情景","预测","容量_kWh","策略","小时末SOC_pct","备用目标_pct","光伏参考_kW","滚动首步预测_kW","负荷_kW","购电_kW","关键缺供_kW","充电_kW","放电_kW"]];
  for (const id of seriesIds) {
    const d = state.run.hourly[id];
    d.time.forEach((t,i) => rows.push([t,scene,model,capacity,id,d.soc[i],d.target[i],d.actual[i],d.forecast[i],d.load[i],d.grid[i],d.unserved[i],
      ...(state.context?.battery[state.caseKey]?.[id]?.[i] ?? ["",""])]));
  }
  csv(rows,prefix+"hourly.csv");
}

const tour = [
  ["先看检修窗口内的光伏预测","对照 P1、P2 与模拟参考。橙色阴影标出 6 月 13 日 06:00–16:00。","forecast",null],
  ["回放同一小时的调度动作","在检修窗口内逐小时播放，比较 S4 和所选策略的 SOC、充放电、购电和关键缺供。","timeline","notice"],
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
by("inspect").addEventListener("input",() => { pausePlayback(); changeHour(); });
by("playback-toggle").addEventListener("click",togglePlayback);
by("ranges").querySelectorAll("button").forEach(b => b.addEventListener("click",()=>setRange(b.dataset.range)));
by("forecast-hour").addEventListener("input",() => goToHour(forecastStart + Number(by("forecast-hour").value)));
by("forecast-jump").addEventListener("click",() => goToHour(forecastStart + Number(by("forecast-hour").value)));
by("forecast-layers").querySelectorAll("button").forEach(button => button.addEventListener("click",() => {
  if (!state.context || state.layer === button.dataset.layer) return;
  state.layer = button.dataset.layer;
  for (const item of by("forecast-layers").querySelectorAll("button")) {
    item.setAttribute("aria-pressed",String(item === button));
  }
  drawForecast().catch(console.error);
}));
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

async function readJson(path) {
  const res = await fetch(path,{cache:"no-cache"});
  if (!res.ok) throw new Error("HTTP "+res.status);
  return res.json();
}

readJson("results.json").then(payload=>{
  if (!payload.scenarios || !Array.isArray(payload.forecast_validation)) {
    throw new Error("Incomplete dashboard bundle");
  }
  state.payload=payload;
  renderValidation();
  show();
}).catch(error=>{
  by("status").textContent="回放数据加载失败，请刷新页面重试。";
  console.error(error);
});

readJson("replay-context.json").then(async context => {
  if (context.forecast?.length !== forecastHours || context.weather?.length !== 72 || !context.battery) {
    throw new Error("Incomplete replay context");
  }
  state.context = context;
  if (state.run) renderHour();
  if (typeof Plotly === "undefined") return;
  by("forecast-interactive").hidden = false;
  await drawForecast();
  if (!by("forecast-data").contains(document.activeElement)) by("forecast-data").open = false;
}).catch(error => {
  by("forecast-interactive").hidden = true;
  console.error(error);
});
