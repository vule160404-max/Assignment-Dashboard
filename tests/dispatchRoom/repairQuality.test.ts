import test from 'node:test';
import assert from 'node:assert/strict';
import {isInstructionEcho,losesCitedEvidence} from '../../src/lib/dispatchRoom/repairAfterReview';

test('compare only new wording to the instruction and preserve concrete reasoning',()=>{
 const before='Purchasing checks stock before confirming a delivery. Operations flags shortages and proposes another date.';
 const pairs=[
 ["Align the mission with the company's growth strategy and ensure it is clearly communicated to employees.","Aligning the mission with the company's growth strategy and ensuring it is clearly communicated to employees will help set a clearer direction for the company."],
 ["Link strategic planning to the company's growth issues and ensure it addresses the lack of alignment between departments.","Strategic planning should be clearly connected to the company's growth issues, ensuring it addresses the lack of alignment between departments."],
 ['Implement a structured decision-making process that requires evidence-based analysis.','I would implement a structured decision-making process that requires evidence-based analysis.']];
 for(const [fix,extra] of pairs){
  assert.equal(isInstructionEcho(before,before+' '+extra,fix),true,fix);
  assert.equal(isInstructionEcho(before,before+' '+extra+' Supervisors should compare dispatch records with signed delivery receipts after every shift.',fix),false);
 }
 assert.equal(isInstructionEcho(before,before+' It is a connected management cycle that includes planning, organizing, leading, and controlling, which must work together to ensure effective and efficient operations.','Define management in own words including the connected management cycle concept'),false);
});

test('review criticism is not a replacement for the text under review',()=>{
 const before='I propose a mission of dependable service.';
 const problem="The mission statement is proposed but not aligned with the company's actual direction or values.";
 const fix="The mission should reflect the company's core purpose and values, not just a proposed statement.";
 const example=' We would tell a customer about a shortage before accepting an order, even at the cost of that sale.';
 assert.equal(isInstructionEcho(before,before+' '+problem+' '+fix,fix,problem),true);
 assert.equal(isInstructionEcho(before,before+' '+problem+example,fix,problem),true);
 assert.equal(isInstructionEcho(before,before+example,fix,problem),false);
 assert.equal(isInstructionEcho(before+' '+problem,before+' '+problem+example,fix,problem),false);
});

test('preserve evidence cited by a second criterion during a rewrite',()=>{
 const {before,after}={"before":"Management involves planning goals, organising resources, leading staff and controlling performance so that actual results shape the next plan. Effectiveness means filling the promised order. Efficiency also requires limiting waste, so holding more perishable stock could solve one problem while creating another. Immediate fixes, such as emergency transfers, may resolve a specific issue but can disrupt other operations, exhaust staff, and lead to lost customers. Staff already cite overwork when leaving. Repeated firefighting could drive away experienced staff, leaving fewer people to spot the next shortage. For example, if a store fills one order urgently, it may not have enough inventory for a promised order, causing a stock-out. If poorly managed, repeated transfers can hide forecasting errors and worsen stock-outs during growth.","after":"Management involves planning goals, organising resources, leading staff, and controlling performance to ensure actual results align with the next plan. In the context of LotusFresh Retail Group, effective management is crucial to address the operational challenges faced due to rapid growth. For instance, the company's expansion has led to issues such as unclear direction, misaligned departmental targets, and poor communication, which hinder efficiency and effectiveness. Management must ensure that planning, organising, leading, and controlling work as a connected cycle to maintain consistency and improve performance. If managers only react to problems instead of managing the business properly, it can lead to operational inefficiencies, staff turnover, and repeated issues such as stock-outs and customer complaints. For example, reactive management in LotusFresh can result in staff feeling overworked and ignored, leading to resignations, and can also cause operational disruptions, such as inventory shortages, which can affect customer satisfaction and business growth."};
 assert.equal(losesCitedEvidence(before,after,[before]),true);
 assert.equal(losesCitedEvidence(before,before.replace('planning goals','setting shared goals'),[before]),false);
 assert.equal(losesCitedEvidence(before,after,['Unrelated material from another paragraph.']),false);
 const quote='A second sample of invoices would reveal missing supplier signatures.';
 assert.equal(losesCitedEvidence(before+' '+quote,before,[quote]),true);
 assert.equal(losesCitedEvidence(before+' '+quote,before+' '+quote,[quote]),false);
});

test('a claim of alignment alone adds no causal link',()=>{
 const {before,after,fix}={"before":"The head of operations should initiate a stock check before accepting an order to ensure inventory levels are sufficient to meet demand. The purchasing manager should coordinate with the inventory team to gather real-time data on stock levels and order history. Assign one counter to report any shortfall to the supervisor before confirmation. Supervisors should invite staff to challenge unsafe promises and back them when a count contradicts the stock record. If the physical count falls short of the order, the supervisor should withhold confirmation and agree a later date with the customer. If a shortage recurs, purchasing should compare demand with stock records and weigh spoilage costs before changing the order quantity. Before accepting the next order, operations should repeat the check and report any remaining gap to purchasing.","fix":"Link the management cycle steps to the specific problems in LotusFresh's operations.","after":"The head of operations should initiate a stock check before accepting an order to ensure inventory levels are sufficient to meet demand. The purchasing manager should coordinate with the inventory team to gather real-time data on stock levels and order history. Assign one counter to report any shortfall to the supervisor before confirmation. Supervisors should invite staff to challenge unsafe promises and back them when a count contradicts the stock record. If the physical count falls short of the order, the supervisor should withhold confirmation and agree a later date with the customer. If a shortage recurs, purchasing should compare demand with stock records and weigh spoilage costs before changing the order quantity. Before accepting the next order, operations should repeat the check and report any remaining gap to purchasing. This process ensures that the management cycle is clearly connected to the specific issues in LotusFresh's operations, addressing the problems of stock-outs, poor communication, and inefficient decision-making."};
 assert.equal(isInstructionEcho(before,after,fix),true);
 const mechanism=' Without a signed count, purchasing may accept a second order against the same stock.';
 assert.equal(isInstructionEcho(before,after+mechanism,fix),false);
 assert.equal(isInstructionEcho(before,before+mechanism,fix),false);
});
