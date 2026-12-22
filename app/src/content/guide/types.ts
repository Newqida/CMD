// The built-in CMD guide shown on /wiki/guide: a tree of short articles, one file per interface language.
// Ids are stable — links of the pages lead to /wiki/guide#<id>.
export interface GuideNode { id: string; title: string; md: string; children?: GuideNode[] }
