import type {DecisionVersion,Vote} from './types'
export function castvote(version:DecisionVersion,vote:Vote): DecisionVersion {
    if(!version.eligibleMemberIds.includes(vote.memberId)) {
        throw new Error(`Member ${vote.memberId} is not eligible to vote on this decision version`)
    }

    const othervotes = version.votes.filter((v) =>v.memberId !== vote.memberId)

    return { ...version, votes: [...othervotes, vote] }
}

export function countvotes(version:DecisionVersion) {
    const agree = version.votes.filter((v) => v.choice === 'agree').length
    const object = version.votes.filter((v) => v.choice === 'object').length
    const silent = version.eligibleMemberIds.length-agree-object
    return {agree,object,silent}
}

export function hasMajority(version :DecisionVersion): boolean {
    const blocked  = version.votes.some((v) => v.choice === 'object' && version.affectedMemberIds.includes(v.memberId))
    if(blocked) return false
    return countvotes(version).agree > version.eligibleMemberIds.length/2
}