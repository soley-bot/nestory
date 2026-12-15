import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { maxWorkbookFileBytes, readWorkbook } from "./read-xlsx";

function workbook(sheetXml: string, sharedStrings: string[] = []) {
  return zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Costs &amp; fees" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/sharedStrings.xml": strToU8(`<sst>${sharedStrings.map((value) => `<si>${value}</si>`).join("")}</sst>`),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${sheetXml}</sheetData></worksheet>`),
    "xl/vbaProject.bin": strToU8("ignored"),
  });
}

describe("readWorkbook", () => {
  it("reads shared text, numbers, formula results and gaps by cell position", () => {
    const sheets = readWorkbook(workbook(
      '<row r="2"><c r="B2" t="s"><v>0</v></c><c r="D2"><v>65.05</v></c><c r="E2" t="str"><f>A1</f><v>Tom &amp; Co</v></c></row>'
      + '<row r="4"><c r="A4" t="inlineStr"><is><t>inline</t></is></c><c r="B4" t="s"><v>1</v></c><c r="C4"/></row>',
      ["<t>PM-0001</t>", "<r><t>Rich </t></r><r><t>text</t></r><rPh><t>skip</t></rPh>"],
    ));
    expect(sheets).toEqual([{
      name: "Costs & fees",
      rows: [[], [null, "PM-0001", null, 65.05, "Tom & Co"], [], ["inline", "Rich text", null]],
    }]);
  });

  it("refuses files that are not a workbook or are too large", () => {
    expect(() => readWorkbook(strToU8("not a zip file"))).toThrow("workbook_unreadable");
    expect(() => readWorkbook(zipSync({ "readme.txt": strToU8("hello") }))).toThrow("workbook_unreadable");
    expect(() => readWorkbook(new Uint8Array(maxWorkbookFileBytes + 1))).toThrow("workbook_too_large");
    expect(() => readWorkbook(workbook('<row r="5001"><c r="A5001"><v>1</v></c></row>'))).toThrow("workbook_too_large");
    expect(readWorkbook(workbook('<row r="1"><c r="A1"><v>1</v></c></row><row r="5001"><c r="A5001" s="3"/></row>'))[0].rows).toEqual([[1]]);
  });
});
