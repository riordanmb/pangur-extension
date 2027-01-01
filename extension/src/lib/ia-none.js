// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What a store build has in place of `ia-page.js`: an Internet Archive book
 * is saved as its record, like any other page, and never fetched.
 */

export const iaFromPage = async () => null;
export const iaFetchable = () => false;
export const iaFetchBatch = async () => [];
export const iaBookPdf = async () => null;
