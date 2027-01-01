/*
 * Zotero's item fields as CSL's, in the shape `Zotero.Schema.init` takes: the
 * one part of Zotero's schema the translation runtime reads, used where a
 * translator meets CSL JSON (the "CSL JSON" translator, ACM's).
 *
 * zotero/zotero-schema, which holds these tables now, states no licence, so
 * the extension does not carry it. These come from Zotero 4.0.29, whose
 * chrome/content/zotero/xpcom/utilities.js (commit cdac94f8) carried them
 * under the licence below. Pangur changed their shape on 1 January 2027 and
 * added the types and names of CSL 1.0.2 (docs.citationstyles.org).
 *
 * Copyright © 2009 Center for History and New Media
 *                  George Mason University, Fairfax, Virginia, USA
 *                  http://zotero.org
 * Changes copyright © 2027 Pangur
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

globalThis.PANGUR_ZOTERO_CSL = {
  csl: {
    types: {
      article: ["preprint"],
      "article-journal": ["journalArticle"],
      "article-magazine": ["magazineArticle"],
      "article-newspaper": ["newspaperArticle"],
      bill: ["bill"],
      book: ["book"],
      broadcast: ["podcast", "tvBroadcast", "radioBroadcast"],
      chapter: ["bookSection"],
      dataset: ["dataset"],
      document: ["document", "attachment", "note"],
      "entry-dictionary": ["dictionaryEntry"],
      "entry-encyclopedia": ["encyclopediaArticle"],
      graphic: ["artwork"],
      hearing: ["hearing"],
      interview: ["interview"],
      legal_case: ["case"],
      legislation: ["statute"],
      manuscript: ["manuscript"],
      map: ["map"],
      motion_picture: ["film", "videoRecording"],
      "paper-conference": ["conferencePaper"],
      patent: ["patent"],
      personal_communication: ["letter", "email", "instantMessage"],
      post: ["forumPost"],
      "post-weblog": ["blogPost"],
      report: ["report"],
      software: ["computerProgram"],
      song: ["audioRecording"],
      speech: ["presentation"],
      standard: ["standard"],
      thesis: ["thesis"],
      webpage: ["webpage"],
    },
    fields: {
      text: {
        title: ["title"],
        "container-title": ["publicationTitle", "reporter", "code"],
        "collection-title": ["seriesTitle", "series"],
        "collection-number": ["seriesNumber"],
        publisher: ["publisher", "distributor"],
        "publisher-place": ["place"],
        authority: ["authority", "court", "legislativeBody", "issuingAuthority"],
        page: ["pages"],
        volume: ["volume", "codeNumber"],
        issue: ["issue", "priorityNumbers"],
        "number-of-volumes": ["numberOfVolumes"],
        "number-of-pages": ["numPages"],
        edition: ["edition"],
        version: ["versionNumber"],
        section: ["section", "committee"],
        genre: ["type", "programmingLanguage"],
        source: ["libraryCatalog"],
        dimensions: ["artworkSize", "runningTime"],
        medium: ["medium", "system"],
        scale: ["scale"],
        archive: ["archive"],
        archive_location: ["archiveLocation"],
        "event-title": ["meetingName", "conferenceName"],
        "event-place": ["eventPlace"],
        PMID: ["PMID"],
        PMCID: ["PMCID"],
        abstract: ["abstractNote"],
        URL: ["url"],
        DOI: ["DOI"],
        ISBN: ["ISBN"],
        ISSN: ["ISSN"],
        "call-number": ["callNumber", "applicationNumber"],
        note: ["extra"],
        number: ["number"],
        "chapter-number": ["session"],
        references: ["history", "references"],
        shortTitle: ["shortTitle"],
        "title-short": ["shortTitle"],
        journalAbbreviation: ["journalAbbreviation"],
        status: ["status", "legalStatus"],
        language: ["language"],
        license: ["rights"],
      },
      date: { issued: "date", accessed: "accessDate", submitted: "filingDate" },
    },
    names: {
      author: "author",
      editor: "editor",
      bookAuthor: "container-author",
      castMember: "performer",
      chair: "chair",
      composer: "composer",
      contributor: "contributor",
      director: "director",
      executiveProducer: "executive-producer",
      guest: "guest",
      host: "host",
      interviewer: "interviewer",
      narrator: "narrator",
      organizer: "organizer",
      podcaster: "host",
      producer: "producer",
      recipient: "recipient",
      reviewedAuthor: "reviewed-author",
      scriptwriter: "script-writer",
      seriesCreator: "series-creator",
      seriesEditor: "collection-editor",
      translator: "translator",
    },
  },
};
