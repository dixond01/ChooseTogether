# ChooseTogether
## Project Summary
ChooseTogether streamlines crowd submission flow for a variety of needs, from talent shows to photo albums to short story collections. Project managers define the rules of the project, participants send submissions in a native form, and reviewers work together to decide which submissions get accepted. ChooseTogether is a web application, available at choosetogether.app, and anyone can sign in with an email, request to create a project, and add reviewers.
## Diagrams
## Demo Video
## Key Learnings
- This project gave me an invaluable opportunity to build an application from database architecture to server set-up to UI design. I had to figure out how each element tied in to the larger design, as well as what the data looked like in the database and R2.
- Programming with AI can help me bring my ideas to life, but I have to be careful with how I use it. I split the project into chunks and went through them one-by-one with a new context window each time, and while this strategy worked, there were sometimes disagreements between agents that could have been settled with a better AGENTS.md or more robust rules. The next time I use AI heavily, I want to establish more programming rules and a design workflow so I don't have to repeat the same commands over again, and agents will use a pattern to present me with information and decisions.
- File storage is a complicated issue, especially when files need to be displayed in the browser. Phone submissions come with incompatible file types that have to be converted by a worker, and both files need to be stored in the cloud somewhere. I originally assumed each file would be stored as bytes or text in the database, but an R2 bucket gives me more storage, and linking to the file's location in the database keeps queries fast.
- Real applications need robust testing. I tried to test the application at every stage, but I didn't have time to investigate all the edge cases, and I'm sure there are parts of the application that don't work as intended. Real applications need iterative, focused testing to root out every bug, and I regret that I didn't have the time to do this because I'm sure it would have turned out much better than it did. 
## Integration with AI
Currently, this project does not integrate with AI. I hope to build out a feature to allow projects to order their submissions based on criteria they define, such as the order of acts in a variety show. This would use AI to interact with the user to come up with a good order and present it visually. This feature has not been implemented yet, however.
## AI Role in Building
AI was my programming and ideation tool in this project. I gave it general tasks (ex. "Build the follow-up email functionality," "Emphasize the submit button"), and I made every significant design and architecture decision, tested the application, and directed the AI at every step. I often asked for recommendations from the AI and chose the best option for my vision. 
## Why This Project Interests Me
This is an application I hope will help my church activities committee as we prepare for our January variety show. We were worried about organizing, storing, and reviewing each submission, and I hope this solution solves the biggest problems.
## Technical Explanation
### Failover Strategy
### Scaling
### Performance
### Authentication
### Concurrency
