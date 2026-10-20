// The built-in CMD guide shown on /wiki/guide: a tree of short articles, one file per interface language.
// Ids are stable — page "i" hints link to /wiki/guide#<id>.
export interface GuideNode { id: string; title: string; md: string; children?: GuideNode[] }
