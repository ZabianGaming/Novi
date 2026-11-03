(function () {
  "use strict";
  var titles = [
    ["Continue Watching", "The Last Horizon", "Northern Lights", "Deep Water", "The Crossing", "After the Storm", "Signal", "Far From Home"],
    ["New releases", "Blue Ridge", "Night Train", "Ember", "The Coast", "Silver Lake", "Second Sunrise", "Northbound"],
    ["Popular", "Open Road", "Black Pine", "Last Light", "The Long Way", "Still Waters", "Dust and Sky", "The Outpost"]
  ];
  var colors = ["#385773", "#59476e", "#34615e", "#674650"];
  var rows = [], remembered = [0, 0, 0, 0], row = 1, column = 0;
  var hosted = document.getElementById("hosted");
  var detail = document.getElementById("detail");
  var back = document.getElementById("back");
  hosted.href = window.NOVI_TV_CONFIG.origin + "/tv";
  rows.push([hosted]);
  hosted.onfocus = function () { row = 0; column = 0; };
  titles.forEach(function (group, index) {
    var section = document.createElement("section");
    var heading = document.createElement("h2");
    heading.textContent = group[0];
    section.appendChild(heading);
    var rail = document.createElement("div");
    rail.className = "rail";
    var cards = group.slice(1).map(function (name, position) {
      var button = document.createElement("button");
      button.className = "card";
      var art = document.createElement("span");
      art.className = "art";
      art.style.backgroundColor = colors[(index + position) % colors.length];
      button.appendChild(art);
      button.appendChild(document.createTextNode(name));
      button.onfocus = function () {
        row = index + 1;
        column = position;
        remembered[row] = position;
      };
      button.onclick = function () {
        document.getElementById("title").textContent = name;
        detail.showModal();
        back.focus();
      };
      rail.appendChild(button);
      return button;
    });
    rows.push(cards);
    section.appendChild(rail);
    document.getElementById("rows").appendChild(section);
  });
  function focus(nextRow, nextColumn) {
    var target = rows[nextRow][nextColumn];
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function closeDetail() {
    detail.close();
    focus(row, column);
  }
  back.onclick = closeDetail;
  detail.addEventListener("cancel", function (event) { event.preventDefault(); closeDetail(); });
  window.addEventListener("keydown", function (event) {
    var code = event.keyCode || event.which;
    if (detail.open) {
      if (code === 461 || code === 27) { event.preventDefault(); closeDetail(); }
      return;
    }
    var nextRow = row, nextColumn = column;
    if (code === 37) nextColumn = Math.max(0, column - 1);
    else if (code === 39) nextColumn = Math.min(rows[row].length - 1, column + 1);
    else if (code === 38 || code === 40) {
      nextRow = Math.max(0, Math.min(rows.length - 1, row + (code === 38 ? -1 : 1)));
      nextColumn = remembered[nextRow];
    } else if (code === 13 && event.target !== rows[row][column]) {
      event.preventDefault();
      rows[row][column].click();
      return;
    } else return;
    event.preventDefault();
    if (nextRow !== row || nextColumn !== column) focus(nextRow, nextColumn);
  });
  focus(row, column);
})();
