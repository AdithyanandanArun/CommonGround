export type Language ='ml' | 'hi' | 'ta' | 'en'
export type DecisionStatus = 'open'| 'agreed' | 'reopened' | 'withdrawn' 
export type VoteChoice = 'agree' | 'object' 
export type Member = {
    id:string
    name:string
    language:Language
    phone?:string
    callOpptIn: boolean
}

export type Proposal = {
    id:string
    groupId:string
    proposerId:string
    text: string
    affectedMemberIds: string[]
    createdAt: string
}
export type Vote = {
    memberId:string
    choice:VoteChoice
    at:string
    reason?:string
}
export type Acknowledgement = {
    memberId:string
    source: 'app' | 'call'
    at:string
}

export type DecisionVersion = {
    number:number
    text:string
    eligibleMemberIds:string[]
    affectedMemberIds:string[]
    votes:Vote[]
    acknowledgements:Acknowledgement[]
    createdAt:string
    reason?:string
}
export type Decision = {
    id:string
    groupId:string
    status:DecisionStatus
    versions:DecisionVersion[]
    dependsOn:string[]
}
