import {it,expect} from "vitest";
import {csvCell,reportCsv,sections,rowText} from "./presentation";
import {sample,empty,linked,head,title,reference,reportId} from "./test-fixtures";
// Minimal RFC-style reader for asserting the serialized logical cells, including
// embedded quotes/newlines rather than splitting raw lines or commas.
function cells(csv:string){
  const rows:string[][]=[];let row:string[]=[],value="",quoted=false;
  for(let i=0;i<csv.length;i++){
    const c=csv[i];
    if(c==='"'){if(quoted&&csv[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&c===","){row.push(value);value="";}
    else if(!quoted&&c==="\r"&&csv[i+1]==="\n"){row.push(value);rows.push(row);row=[];value="";i++;}
    else value+=c;
  }
  return rows;
}
it("quotes every cell and neutralizes leading controls/whitespace and all formula prefixes",()=>{
  for(const s of ["=1","+1","-1","@SUM(1)","  =1","\t-1","\r\n+1","\u0001@X","\ufeff=1","\u200b=1","\tplain"])expect(csvCell(s)).toBe(String.fromCharCode(34,39)+s+String.fromCharCode(34));
  expect(csvCell('a,"b"\nnext')).toBe('"a,""b""\nnext"');
  expect(csvCell("000123")).toBe('"000123"');expect(csvCell(head)).toBe('"'+head+'"');
  expect(csvCell(5000)).toBe('"5000"');expect(csvCell(null)).toBe('""');
});
it("serializes full rectangular snapshot, all canonical rows and attribution without changing identifiers",()=>{
  const r=sample(),data=sections(r),[header,...rows]=cells(reportCsv(r));
  expect(data.map(x=>[x.name,x.rows.length])).toEqual([["Snapshot",1],["Events",1],["Participants",2],["Checkpoints",4],["Disputes",1],["Decisions",1],["Clearance corrections",1],["Settlement history",3]]);
  expect(rows.every(x=>x.length===header.length&&x[header.indexOf("report_id")]===reportId)).toBe(true);
  let at=0;
  for(const section of data)for(const row of section.rows){
    const record=rows[at++];expect(record[0]).toBe(section.name);
    for(const [k,v] of Object.entries(row))expect(record[header.indexOf(k)]).toBe(cells(csvCell(v)+"\r\n")[0][0]);
  }
  expect(at).toBe(rows.length);
  expect(rows.some(x=>x[header.indexOf("student_id")]===linked)).toBe(true);
  expect(rows[0][header.indexOf("head_revision")]).toBe(head);
  expect(rows[0][header.indexOf("excess_centavos")]).toBe("5000");
  expect(rows[0][header.indexOf("outstanding_centavos")]).toBe("5000");
  expect(reportCsv(r)).toContain(csvCell(reference));
  expect(rowText(data[1].rows[0])).toContain(title);
  expect(reportCsv(empty())).toContain("Settlement history (empty)");
});
