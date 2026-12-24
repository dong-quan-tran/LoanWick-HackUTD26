"""Read only Word body paragraphs. Never expand the package onto disk."""
import io
import json
import sys
import zipfile
from xml.etree import ElementTree as ET


def xml_part(package, name):
    part = package.getinfo(name)
    if part.file_size > 4_000_000 or part.flag_bits & 1:
        raise ValueError("Unsupported package part")
    xml = package.read(part).decode("utf-8-sig")
    if "<!DOCTYPE" in xml or "<!ENTITY" in xml:
        raise ValueError("Unexpected XML declarations")
    return ET.fromstring(xml)


def paragraphs(data):
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        if len(package.namelist()) != len(set(package.namelist())):
            raise ValueError("Duplicate package parts")
        types = xml_part(package, "[Content_Types].xml")
        main = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
        if not any(item.get("PartName") == "/word/document.xml" and
                   item.get("ContentType") == main for item in types):
            raise ValueError("Missing Word document")
        doc = xml_part(package, "word/document.xml")
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    body = doc.find(w + "body")
    if body is None or doc.tag != w + "document":
        raise ValueError("Missing body")
    return ["".join(node.text or "" if node.tag == w + "t" else " "
                    for node in para.iter() if node.tag in (w + "t", w + "tab", w + "br"))
            for para in body.iter(w + "p")]


if __name__ == "__main__":
    json.dump(paragraphs(sys.stdin.buffer.read()), sys.stdout)
